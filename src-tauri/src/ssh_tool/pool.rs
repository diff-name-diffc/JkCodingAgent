//! SSH 连接池：异步锁、per-key 单飞门闩建连、代次防陈旧入池与节流空闲回收。

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::{watch, Mutex};

use super::connection::connect;
use super::{
    unix_now_ms, SshConnection, SshServerConfig, SshSessionKey, SshSessionManager,
    CONNECTION_IDLE_SECS,
};
use crate::shared::cancel::wait_for_explicit_cancel;

/// 空闲回收的最小间隔：避免每次并发取连接都全表扫描并争抢同一把锁。
const REAP_INTERVAL_SECS: u64 = 60;
/// 连接池内存锁最大等待时间：临界区纯内存操作正常微秒级返回，超时兜底防异常拖死。
pub(super) const POOL_LOCK_TIMEOUT_SECS: u64 = 5;
/// 同 key 门闩排队 + 单次建连调用的总阶段预算。
const CONNECT_PHASE_TIMEOUT_SECS: u64 = 80;
const CONNECT_CALL_TIMEOUT_SECS: u64 = 75;

pub(super) type PoolMap = HashMap<SshSessionKey, Arc<SshConnection>>;
pub(super) type GateMap = HashMap<SshSessionKey, Arc<Mutex<()>>>;

impl SshSessionManager {
    pub(super) async fn lock_sessions(
        &self,
    ) -> Result<tokio::sync::MutexGuard<'_, PoolMap>, String> {
        tokio::time::timeout(
            Duration::from_secs(POOL_LOCK_TIMEOUT_SECS),
            self.sessions.lock(),
        )
        .await
        .map_err(|_| "SSH 连接池锁等待超时（5s），请重试本次调用".to_string())
    }

    async fn cached_healthy(
        &self,
        key: &SshSessionKey,
    ) -> Result<Option<Arc<SshConnection>>, String> {
        let mut removed = None;
        let found = {
            let mut guard = self.lock_sessions().await?;
            match guard.get(key) {
                Some(cached) if cached.handle.is_closed() => {
                    removed = guard.remove(key);
                    None
                }
                Some(cached) => Some(cached.clone()),
                None => None,
            }
        };
        drop(removed);
        Ok(found)
    }

    pub(super) async fn key_gate(&self, key: &SshSessionKey) -> Result<Arc<Mutex<()>>, String> {
        let mut map = tokio::time::timeout(
            Duration::from_secs(POOL_LOCK_TIMEOUT_SECS),
            self.key_gates.lock(),
        )
        .await
        .map_err(|_| "SSH 连接池门闩索引锁超时".to_string())?;
        if map.len() >= 64 {
            map.retain(|_, gate| Arc::strong_count(gate) > 1);
        }
        Ok(map
            .entry(key.clone())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone())
    }

    /// 取指定 key 的连接；不存在或已断开则按 per-key 门闩单飞建立后入池。
    pub(in crate::ssh_tool) async fn connection_for(
        &self,
        key: SshSessionKey,
        server: &SshServerConfig,
    ) -> Result<Arc<SshConnection>, String> {
        self.connection_for_cancellable(key, server, None).await
    }

    pub(in crate::ssh_tool) async fn connection_for_cancellable(
        &self,
        key: SshSessionKey,
        server: &SshServerConfig,
        cancel_rx: Option<watch::Receiver<bool>>,
    ) -> Result<Arc<SshConnection>, String> {
        self.maybe_reap_idle_connections();
        if let Some(cached) = self.cached_healthy(&key).await? {
            return Ok(cached);
        }

        let phase = async {
            let gate = self.key_gate(&key).await?;
            // 门闩内只串行化同 key 的建连，其他 key 的并发命令完全不受影响。
            let _permit = tokio::select! {
                biased;
                _ = wait_for_explicit_cancel(cancel_rx.clone()) => {
                    return Err(format!("连接 SSH server {} 已取消", server.id));
                }
                acquired = gate.lock() => acquired,
            };
            // 双检：排队期间已有其他调用方建好连接则直接复用，不再重复握手。
            if let Some(cached) = self.cached_healthy(&key).await? {
                return Ok(cached);
            }
            let epoch = self.epoch.load(Ordering::Relaxed);
            let handle = tokio::select! {
                biased;
                _ = wait_for_explicit_cancel(cancel_rx.clone()) => {
                    return Err(format!("连接 SSH server {} 已取消", server.id));
                }
                res = tokio::time::timeout(
                    Duration::from_secs(CONNECT_CALL_TIMEOUT_SECS),
                    connect(server, &self.db),
                ) => match res {
                    Ok(result) => result?,
                    Err(_) => {
                        return Err(format!(
                            "连接 SSH server {} 超时（{CONNECT_CALL_TIMEOUT_SECS}s 内未完成建连与认证）",
                            server.id
                        ));
                    }
                },
            };
            let connection = Arc::new(SshConnection::new(handle));
            let mut replaced = None;
            let chosen = {
                let mut guard = self.lock_sessions().await?;
                if self.epoch.load(Ordering::Relaxed) != epoch {
                    // 连接期间配置已保存并清空连接池：旧配置连接不入池，在锁外丢弃。
                    None
                } else if let Some(existing) =
                    guard.get(&key).filter(|c| !c.handle.is_closed()).cloned()
                {
                    Some(existing)
                } else {
                    replaced = guard.insert(key.clone(), connection.clone());
                    Some(connection.clone())
                }
            };
            drop(replaced);
            match chosen {
                Some(chosen) => Ok(chosen),
                None => Err(format!(
                    "SSH server {} 的配置在连接期间已变更，本次连接已丢弃，请重试",
                    server.id
                )),
            }
        };
        tokio::select! {
            biased;
            _ = wait_for_explicit_cancel(cancel_rx.clone()) => {
                Err(format!("连接 SSH server {} 已取消", server.id))
            }
            result = tokio::time::timeout(Duration::from_secs(CONNECT_PHASE_TIMEOUT_SECS), phase) => {
                result.map_err(|_| {
                    format!(
                        "连接 SSH server {} 超过连接阶段总预算（{CONNECT_PHASE_TIMEOUT_SECS}s）",
                        server.id
                    )
                })?
            }
        }
    }

    /// 节流空闲回收：间隔未到直接原子读返回；到点时只有一个调用者用 `try_lock`
    /// 尝试清理，拿不到锁就跳过本次（后台维护绝不阻塞业务取连接）。
    /// 被移除的连接移入 `removed` 并在锁释放后统一 drop。
    pub(super) fn maybe_reap_idle_connections(&self) {
        let now = unix_now_ms();
        let interval_ms = REAP_INTERVAL_SECS * 1_000;
        let last = self.last_reap_ms.load(Ordering::Relaxed);
        if now.saturating_sub(last) < interval_ms {
            return;
        }
        if self
            .last_reap_ms
            .compare_exchange(last, now, Ordering::Relaxed, Ordering::Relaxed)
            .is_err()
        {
            return;
        }
        let mut removed = Vec::new();
        if let Ok(mut guard) = self.sessions.try_lock() {
            let expired: Vec<SshSessionKey> = guard
                .iter()
                .filter(|(_, connection)| connection.idle_secs() >= CONNECTION_IDLE_SECS)
                .map(|(k, _)| k.clone())
                .collect();
            for k in expired {
                if let Some(connection) = guard.remove(&k) {
                    removed.push(connection);
                }
            }
        }
        drop(removed);
    }

    /// 配置保存后丢弃全部复用连接（凭据可能已变更）：先推进 epoch 使在途建连失效，
    /// 再清空 HashMap，被移除的连接在锁外 drop。
    pub(super) async fn drop_all(&self) {
        self.epoch.fetch_add(1, Ordering::Relaxed);
        let removed: Vec<Arc<SshConnection>> = match self.lock_sessions().await {
            Ok(mut guard) => guard.drain().map(|(_, value)| value).collect(),
            Err(error) => {
                eprintln!("[ssh-tool] {error}（跳过连接池清空）");
                return;
            }
        };
        drop(removed);
    }

    pub(super) async fn drop_session(&self, key: &SshSessionKey) {
        let removed = match self.lock_sessions().await {
            Ok(mut guard) => guard.remove(key),
            Err(error) => {
                eprintln!("[ssh-tool] 移除缓存连接失败：{error}");
                None
            }
        };
        drop(removed);
    }
}
