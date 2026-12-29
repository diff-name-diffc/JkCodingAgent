pub mod db;
pub(crate) mod memo;
pub(crate) mod term;

mod command_exec;
mod command_stream;
pub(crate) mod commands;
pub(crate) mod config_import;
mod connection;
mod exec;
mod exec_drain;
mod pool;
#[cfg(test)]
mod pool_tests;
mod prompt_detect;
mod prompt_rules;
mod stream;
pub(crate) mod sync;
mod types;
mod validation;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use russh::client::Handle;
use tokio::sync::Mutex;

pub use command_exec::MAX_STDIN_CHARS;
pub(crate) use command_exec::{CommandFailure, CommandFailureKind};
use connection::SshClientHandler;
pub use db::{SharedPool, SshDb};
use pool::{GateMap, PoolMap};
pub(crate) use types::SshStreamResult;
pub use types::{
    SshAuthMethod, SshExecResult, SshMemoPayload, SshServerConfig, SshServerSummary, SshToolsConfig,
};
/// 单条命令 timeout_secs 的唯一定义（策略层夹紧、工具内夹紧、工具 schema
/// 的 `maximum` 都引用它）。前端 `ssh-limits.ts` 镜像同一数值。
pub(crate) use validation::MAX_TIMEOUT_SECS as MAX_COMMAND_TIMEOUT_SECS;
use validation::{validate_config, MAX_OUTPUT_BYTES, MAX_TIMEOUT_SECS};

/// POSIX 单引号转义：把字符串包进 `'...'`，其中单引号替换为 `'\''`。
/// 命令执行（sudo 包装）、目录同步（rsync 参数）与 term 启动（tmux 命令
/// 拼装）共用的注入面关键函数——同一语义必须单一实现，多处副本会各自演进漂移。
pub(crate) fn shell_single_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

/// 连接池中空闲连接的保留时长；正在执行命令的连接不受影响。
const CONNECTION_IDLE_SECS: u64 = 30 * 60;
/// 命令预算之外的前置开销余量（秒）：覆盖连接阶段 ≤80s + 首轮 setup 失败 ≤15s + 重连 ≤80s。
pub(crate) const SSH_EXECUTE_OVERHEAD_SECS: u64 = 200;
/// 宿主总预算超时触发取消后，留给底层 drain / close 收尾的宽限期。
pub(crate) const SSH_EXECUTE_CANCEL_GRACE_SECS: u64 = 8;

/// SSH 连接池与全局配置仓库。
///
/// 配置（服务器凭据 / 主机密钥）权威存储在全局 SQLite 库（`SshDb`），
/// 对所有项目与聊天上下文共享；本结构只额外持有跨命令复用的连接池。
///
/// 并发模型（russh 多路复用）：
/// - 连接池锁一律使用 `tokio::sync::Mutex` 异步锁并包有限超时，绝不在 tokio worker
///   上同步 `pthread_cond_wait`，也不在持锁期间做网络 I/O 或跨 `.await` 持锁；
/// - 被淘汰 / 替换 / 清空的连接一律先移出到锁外再 drop；
/// - 同一 `(server_id, session_id)` 的并发建连按 per-key 门闩单飞，杜绝并发握手竞争与重复丢弃；
/// - 建立连接（TCP + 握手 + 认证 + 主机密钥校验）在 `sessions` 锁外、门闩内进行，不同 key 互不阻塞；
/// - `epoch` 代次防止「配置已保存清空连接池后，在途旧握手又把旧凭据连接插回池中」；
/// - 空闲回收按间隔节流 + `try_lock` 非阻塞尝试，只读 `last_used_ms` 原子量，不拖延取连接请求。
#[derive(Clone)]
pub struct SshSessionManager {
    db: SshDb,
    sessions: Arc<Mutex<PoolMap>>,
    key_gates: Arc<Mutex<GateMap>>,
    last_reap_ms: Arc<AtomicU64>,
    epoch: Arc<AtomicU64>,
}

#[derive(Debug, Clone, Hash, PartialEq, Eq)]
struct SshSessionKey {
    server_id: String,
    session_id: String,
}

struct SshConnection {
    /// russh 会话句柄：可克隆、线程安全，命令通过它打开独立 channel 执行。
    handle: Handle<SshClientHandler>,
    /// 最近一次命令结束的 Unix 毫秒时间戳；原子量供空闲回收无锁读取。
    last_used_ms: AtomicU64,
}

impl SshConnection {
    fn new(handle: Handle<SshClientHandler>) -> Self {
        Self {
            handle,
            last_used_ms: AtomicU64::new(unix_now_ms()),
        }
    }

    fn touch(&self) {
        self.last_used_ms.store(unix_now_ms(), Ordering::Relaxed);
    }

    fn idle_secs(&self) -> u64 {
        unix_now_ms().saturating_sub(self.last_used_ms.load(Ordering::Relaxed)) / 1000
    }
}

fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

impl SshSessionManager {
    pub fn new(pool: SharedPool) -> Self {
        Self {
            db: SshDb::new(pool),
            sessions: Arc::new(Mutex::new(HashMap::new())),
            key_gates: Arc::new(Mutex::new(HashMap::new())),
            last_reap_ms: Arc::new(AtomicU64::new(0)),
            epoch: Arc::new(AtomicU64::new(0)),
        }
    }

    pub async fn load_config_async(&self) -> Result<SshToolsConfig, String> {
        let ssh_db = self.db.clone();
        tokio::task::spawn_blocking(move || ssh_db.load_config())
            .await
            .map_err(|error| error.to_string())?
    }

    /// 保存全局服务器列表：校验 → 全量替换入库 → 丢弃全部复用连接
    /// （凭据可能已变更，旧连接不可继续使用）。
    ///
    /// 被删服务器的备忘录文件在提交后 best-effort 清理（文件删除失败不
    /// 影响保存结果，仅留痕——DB 行已随事务提交，重试也救不回孤儿文件，
    /// 同 `project_delete` 的「事务内删行、提交后清文件」模式）。
    pub async fn save_config_async(
        &self,
        config: SshToolsConfig,
    ) -> Result<SshToolsConfig, String> {
        let ssh_db = self.db.clone();
        let (cleaned, removed) = tokio::task::spawn_blocking(move || {
            let cleaned = validate_config(config)?;
            let removed = ssh_db.save_servers(&cleaned.servers)?;
            Ok::<_, String>((cleaned, removed))
        })
        .await
        .map_err(|error| error.to_string())??;
        self.drop_all().await;
        if !removed.is_empty() {
            let _ = tokio::task::spawn_blocking(move || {
                for server_id in &removed {
                    if let Err(error) = memo::delete_memo_file(server_id) {
                        eprintln!(
                            "[ssh-tool] 清理已删除服务器 {server_id} 的运维备忘录失败：{error}"
                        );
                    }
                }
            })
            .await;
        }
        Ok(cleaned)
    }

    /// 列出已启用的 SSH server（不含凭据、端口等敏感字段，仅含主机地址 host）。
    /// 每台附 `memo_chars`（运维备忘录字符数），供智能体判断已有积累。
    pub async fn list_servers_async(&self) -> Result<Vec<SshServerSummary>, String> {
        let ssh_db = self.db.clone();
        tokio::task::spawn_blocking(move || {
            let config = ssh_db.load_config()?;
            Ok(config
                .servers
                .into_iter()
                .filter(|server| server.enabled)
                .map(|server| {
                    let memo_chars = memo::memo_char_count(&server.id);
                    SshServerSummary {
                        id: server.id,
                        name: server.name,
                        host: server.host,
                        description: server.description,
                        tags: server.tags,
                        memo_chars,
                    }
                })
                .collect())
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// 按 id 读取服务器完整配置（**不限 enabled**）。备忘录等附属资源的
    /// 读写不要求服务器处于启用状态——禁用中的服务器积累的环境知识仍可
    /// 读写；不存在返回 `Ok(None)`。
    pub async fn find_server_any_async(
        &self,
        server_id: &str,
    ) -> Result<Option<SshServerConfig>, String> {
        let ssh_db = self.db.clone();
        let id = server_id.to_string();
        tokio::task::spawn_blocking(move || {
            let config = ssh_db.load_config()?;
            Ok::<_, String>(config.servers.into_iter().find(|server| server.id == id))
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// 读取指定已启用服务器的完整配置。
    pub async fn server_config_async(&self, server_id: String) -> Result<SshServerConfig, String> {
        let ssh_db = self.db.clone();
        tokio::task::spawn_blocking(move || ssh_db.find_enabled_server(&server_id))
            .await
            .map_err(|error| error.to_string())?
    }
}
