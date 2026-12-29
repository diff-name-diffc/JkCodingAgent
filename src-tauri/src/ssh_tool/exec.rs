//! `ssh_exec` 执行入口：DB 配置读取预算、参数/提权校验、宿主总预算与取消宽限收口。

use std::pin::pin;
use std::time::{Duration, Instant};

use tokio::sync::watch;

use super::command_exec::run_command_on_connection;
use super::validation::{validate_command, validate_session_id};
use super::{
    CommandFailure, CommandFailureKind, SshExecResult, SshServerConfig, SshSessionKey,
    SshSessionManager, MAX_OUTPUT_BYTES, MAX_STDIN_CHARS, MAX_TIMEOUT_SECS,
    SSH_EXECUTE_CANCEL_GRACE_SECS, SSH_EXECUTE_OVERHEAD_SECS,
};
use crate::shared::cancel::{wait_for_explicit_cancel, CancelSignal};

const DB_LOOKUP_TIMEOUT_SECS: u64 = 15;

impl SshSessionManager {
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn execute(
        &self,
        server_id: String,
        session_id: String,
        command: String,
        stdin: Option<String>,
        timeout_secs: Option<u64>,
        cancel_rx: Option<watch::Receiver<bool>>,
        elevate: bool,
    ) -> Result<SshExecResult, CommandFailure> {
        let ssh_db = self.db.clone();
        let lookup_id = server_id.clone();
        let lookup = tokio::task::spawn_blocking(move || ssh_db.find_enabled_server(&lookup_id));
        let server = tokio::select! {
            biased;
            _ = wait_for_explicit_cancel(cancel_rx.clone()) => {
                return Err(CommandFailure {
                    message: "SSH 调用已取消，未执行命令".into(),
                    stale: false,
                    kind: CommandFailureKind::CancelledNotSent,
                });
            }
            res = tokio::time::timeout(Duration::from_secs(DB_LOOKUP_TIMEOUT_SECS), lookup) => {
                match res {
                    Ok(joined) => joined
                        .map_err(|error| CommandFailure::other(error.to_string()))?
                        .map_err(CommandFailure::other)?,
                    Err(_) => {
                        return Err(CommandFailure::other(format!(
                            "读取 SSH server {server_id} 配置超时（{DB_LOOKUP_TIMEOUT_SECS}s）"
                        )));
                    }
                }
            }
        };
        let timeout_secs = timeout_secs.unwrap_or(server.default_timeout_secs);
        let timeout_secs = timeout_secs.clamp(1, MAX_TIMEOUT_SECS);
        let max_output_bytes = server.max_output_bytes.clamp(1, MAX_OUTPUT_BYTES);
        validate_session_id(&session_id).map_err(CommandFailure::other)?;
        validate_command(&command).map_err(CommandFailure::other)?;
        if let Some(input) = stdin.as_deref() {
            let chars = input.chars().count();
            if chars > MAX_STDIN_CHARS {
                return Err(CommandFailure::other(format!(
                    "错误：stdin 长度 {chars} 字符超过上限 {MAX_STDIN_CHARS}，请改用分批写入"
                )));
            }
        }
        // 提权：复用服务器配置的登录密码作 sudo 口令。sudo 认证口令与 SSH
        // 登录口令在多数机器上是同一份（sudo 默认校验调用者口令），故不新增
        // 独立凭据字段。口令只在传输层的 channel stdin 内出现，绝不出现在
        // 命令串或错误文本中。密钥登录的服务器常未配置口令：
        // 空口令的 sudo 包装必然认证失败，且会把空行留在 stdin 流里，提权前
        // 显式拒绝。
        let elevation = match elevate {
            false => None,
            true if server.password.is_empty() => {
                return Err(CommandFailure::other(
                    "错误：服务器未配置登录口令（可能为密钥登录），无法通过 sudo 提权；请改用免密账号（NOPASSWD）或在服务器设置中补充口令。"
                        .to_string(),
                ));
            }
            true => Some(server.password.clone()),
        };

        let key = SshSessionKey {
            server_id: server.id.clone(),
            session_id: session_id.clone(),
        };
        // 宿主总预算兜底：命令 drain 预算 + 前置建连/setup/重连余量。
        // 即使内部某条异步路径异常挂起，也能先触发取消清理再限时返回给调用方。
        let budget = Duration::from_secs(timeout_secs + SSH_EXECUTE_OVERHEAD_SECS);
        let budget_secs = budget.as_secs();
        let signal = CancelSignal::new(cancel_rx);
        let inner = self.execute_inner(
            key.clone(),
            &server,
            &session_id,
            &command,
            stdin.as_deref(),
            timeout_secs,
            max_output_bytes,
            signal.receiver(),
            elevation.as_deref(),
        );
        let mut inner = pin!(inner);
        match tokio::time::timeout(budget, &mut inner).await {
            Ok(result) => result,
            Err(_) => {
                signal.cancel();
                match tokio::time::timeout(
                    Duration::from_secs(SSH_EXECUTE_CANCEL_GRACE_SECS),
                    &mut inner,
                )
                .await
                {
                    Ok(Ok(mut out)) => {
                        out.cancelled = true;
                        out.external_state_unknown = true;
                        out.stderr.push_str(&format!(
                            "\n[SSH 命令超过宿主总预算（{budget_secs}s），已触发宿主侧兜底取消；远端进程可能仍在运行，重跑前先核实。]"
                        ));
                        Ok(out)
                    }
                    Ok(Err(failure)) => Err(failure),
                    Err(_) => {
                        self.drop_session(&key).await;
                        Err(CommandFailure {
                            message: format!(
                                "SSH 命令超过宿主总预算（{budget_secs}s）且取消清理超时，已强制放弃本次调用（external_state_unknown），连接已回收；远端副作用状态未知，重跑前先核实"
                            ),
                            stale: true,
                            kind: CommandFailureKind::ExternalStateUnknown,
                        })
                    }
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn execute_inner(
        &self,
        key: SshSessionKey,
        server: &SshServerConfig,
        session_id: &str,
        command: &str,
        stdin: Option<&str>,
        timeout_secs: u64,
        max_output_bytes: usize,
        cancel_rx: watch::Receiver<bool>,
        elevation: Option<&str>,
    ) -> Result<SshExecResult, CommandFailure> {
        let cancelled_failure = || CommandFailure {
            message: "SSH 调用已取消，未执行命令".into(),
            stale: false,
            kind: CommandFailureKind::CancelledNotSent,
        };
        let server_id = server.id.as_str();
        let connection = self
            .connection_for_cancellable(key.clone(), server, Some(cancel_rx.clone()))
            .await
            .map_err(|message| {
                if *cancel_rx.borrow() {
                    cancelled_failure()
                } else {
                    CommandFailure::other(message)
                }
            })?;
        // 计时起点必须在建连之后：建连（TCP / 握手 / 认证 / channel open）
        // 属于前置开销，算进命令预算会把慢链路的正常命令挤成超时。
        let started = Instant::now();
        let result = match run_command_on_connection(
            &connection,
            server_id,
            session_id,
            command,
            stdin,
            timeout_secs,
            max_output_bytes,
            started,
            Some(cancel_rx.clone()),
            elevation,
        )
        .await
        {
            Ok(result) => Ok(result),
            Err(failure) if failure.stale => {
                // 缓存连接已断：丢弃入池记录，重连后重试一次。
                self.drop_session(&key).await;
                if *cancel_rx.borrow() {
                    return Err(cancelled_failure());
                }
                let connection = self
                    .connection_for_cancellable(key.clone(), server, Some(cancel_rx.clone()))
                    .await
                    .map_err(|message| {
                        if *cancel_rx.borrow() {
                            cancelled_failure()
                        } else {
                            CommandFailure::other(message)
                        }
                    })?;
                // 重试用全新预算：复用上一次的起点会让重试一进 drain 就撞上
                // 已经耗尽的 deadline，被直接判超时。
                run_command_on_connection(
                    &connection,
                    server_id,
                    session_id,
                    command,
                    stdin,
                    timeout_secs,
                    max_output_bytes,
                    Instant::now(),
                    Some(cancel_rx),
                    elevation,
                )
                .await
            }
            Err(failure) => Err(failure),
        };
        if let Err(failure) = &result {
            if matches!(failure.kind, CommandFailureKind::ExternalStateUnknown) {
                // 执行请求已发出但结果未知：连接状态存疑，回收出池，
                // 不把半坏连接留给后续命令（下次重建）。
                self.drop_session(&key).await;
            }
        }
        result
    }
}
