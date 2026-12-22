//! SSH 远程命令安全审查门禁（零 rig 依赖）。
//! 供 MCP 工具（`ssh_exec` / `ssh_tmux_install` / `ssh_log_discover` / `ssh_log_snapshot_update`）共用。
//! 复用 `ssh_review::review_shell_command` 的 ALLOW/DENY 协议、用户提示词与完整载荷（含 stdin）。

use std::path::Path;

use serde_json::Value;
use tokio::sync::watch;

use crate::agent::command_history::{self, CommandHistoryStatus};
use crate::agent::review_gate::{
    confirmable_reason, needs_user_confirmation, never_confirmable, ToolReviewContext,
};
use crate::agent::ssh_review::{
    with_confirm_guidance, CommandReviewPayload, SshReviewServerInfo, USER_CONFIRM_MARKER,
};
use crate::agent::tool_error::ToolError;
use crate::ssh_tool::{SshAuditReview, SshSessionManager};

pub(crate) struct SshCommandGateRequest<'a> {
    pub manager: &'a SshSessionManager,
    pub workspace: &'a Path,
    pub workspace_id: &'a str,
    pub session_title: &'a str,
    pub server_id: &'a str,
    pub session_id: &'a str,
    pub tool_name: &'a str,
    pub command: &'a str,
    pub stdin: Option<String>,
    pub elevate: bool,
    pub args: &'a Value,
    pub screen_context: Option<String>,
    pub review_context: &'a ToolReviewContext,
    pub cancel_rx: Option<watch::Receiver<bool>>,
}

pub(crate) async fn authorize_ssh_command(
    request: SshCommandGateRequest<'_>,
) -> Result<Option<SshAuditReview>, ToolError> {
    let SshCommandGateRequest {
        manager,
        workspace,
        workspace_id,
        session_title,
        server_id,
        session_id,
        tool_name,
        command,
        stdin,
        elevate,
        args,
        screen_context,
        review_context,
        cancel_rx,
        ..
    } = request;

    if cancel_rx.as_ref().is_some_and(|rx| *rx.borrow()) {
        return Err(ToolError::cancelled("错误：命令执行前已取消"));
    }

    let audit_block = |reason: &str, review_reason: &str, blocked_review: SshAuditReview| {
        let manager = manager.clone();
        let workspace = workspace.to_path_buf();
        let workspace_id = workspace_id.to_string();
        let session_title = session_title.to_string();
        let server_id = server_id.to_string();
        let session_id = session_id.to_string();
        let tool_name = tool_name.to_string();
        let command = command.to_string();
        let reason = reason.to_string();
        let review_reason = review_reason.to_string();
        async move {
            command_history::record(
                &workspace_id,
                &tool_name,
                &server_id,
                &command,
                CommandHistoryStatus::Blocked,
                &review_reason,
            );
            let detail = manager
                .record_review_blocked(
                    workspace,
                    workspace_id,
                    session_title,
                    server_id,
                    session_id,
                    command,
                    blocked_review,
                )
                .await
                .ok()
                .map(|r| {
                    format!(
                        "\n\n{}",
                        crate::ssh_tool::render_ssh_audit_record_markdown(&r)
                    )
                })
                .unwrap_or_default();
            ToolError::new(format!("错误：{reason}{detail}")).with_code("refused")
        }
    };

    if never_confirmable(command) {
        let reason =
            "命令命中不可确认的灾难或远程脚本管道执行模式，已直接拒绝（免审模式同样不放行）";
        return Err(audit_block(
            reason,
            reason,
            SshAuditReview {
                allowed: false,
                user_approved: false,
                reason: reason.to_string(),
            },
        )
        .await);
    }

    let server = manager
        .server_config_async(server_id.to_string())
        .await
        .map_err(|error| ToolError::new(format!("错误：{error}")))?;

    if !server.review_enabled {
        if !elevate {
            return Ok(None);
        }
        if review_context.auto_approve {
            return Ok(Some(SshAuditReview {
                allowed: true,
                user_approved: true,
                reason: "服务器已关闭执行前审查，提权命令经会话免审模式放行".to_string(),
            }));
        }
        let reason = format!(
            "「{USER_CONFIRM_MARKER}」服务器已关闭执行前审查，提权（sudo）命令需用户确认（可在对话中确认后重发，或开启会话「免审」）"
        );
        let message = with_confirm_guidance(format!("命令已被安全审查拦截：{reason}"), &reason);
        return Err(audit_block(
            &message,
            &reason,
            SshAuditReview {
                allowed: false,
                user_approved: false,
                reason: reason.clone(),
            },
        )
        .await);
    }

    if !review_context.is_configured() {
        let reason = "未配置安全审查模型，fail-closed 拒绝执行命令".to_string();
        return Err(audit_block(
            &format!("{reason}。如需放行可在 SSH 工具配置中关闭该服务器的「执行前审查」开关"),
            &reason,
            SshAuditReview {
                allowed: false,
                user_approved: false,
                reason: reason.clone(),
            },
        )
        .await);
    }

    let intent = ["intent", "compress_intent"]
        .into_iter()
        .find_map(|key| args.get(key).and_then(Value::as_str).map(str::trim))
        .filter(|s| !s.is_empty())
        .unwrap_or(session_title)
        .to_string();
    let payload = CommandReviewPayload {
        intent,
        task: review_context.user_task.clone(),
        target: SshReviewServerInfo {
            id: server.id.clone(),
            description: server.description.clone(),
            host: server.host.clone(),
            port: server.port,
            username: server.username.clone(),
            tags: server.tags.clone(),
            elevated: elevate,
        },
        command_history: command_history::render_for_review(workspace_id),
        screen_context,
        command: command.to_string(),
        stdin,
    };

    match review_context.review_command(&payload).await {
        Ok(verdict) if verdict.allowed => Ok(Some(SshAuditReview {
            allowed: true,
            user_approved: false,
            reason: verdict.reason,
        })),
        Ok(verdict) => {
            let base_reason = if verdict.reason.trim().is_empty() {
                "审查模型判定拒绝（未给出原因）".to_string()
            } else {
                verdict.reason
            };
            let confirmable = needs_user_confirmation(&base_reason, command, elevate);
            if confirmable && review_context.auto_approve {
                return Ok(Some(SshAuditReview {
                    allowed: true,
                    user_approved: true,
                    reason: format!("免审模式自动放行：{base_reason}"),
                }));
            }
            let reason = if confirmable {
                confirmable_reason(&base_reason, elevate)
            } else {
                base_reason
            };
            let summary = format!("安全审查未放行：{reason}");
            let message = if confirmable {
                let guided = with_confirm_guidance(summary, &reason);
                format!("{guided}\n\n也可开启会话「免审」后重试（高危审批将自动放行）")
            } else {
                summary
            };
            Err(audit_block(
                &message,
                &summary_plain(&message),
                SshAuditReview {
                    allowed: false,
                    user_approved: false,
                    reason: message.clone(),
                },
            )
            .await)
        }
        Err(error) => {
            let reason = format!("审查服务异常：{error}");
            let message = format!(
                "命令已被安全审查拦截（{reason}）。审查服务异常属 fail-closed 拦截，免审不会跳过故障审查；请检查审查模型配置后重试"
            );
            Err(audit_block(
                &message,
                &reason,
                SshAuditReview {
                    allowed: false,
                    user_approved: false,
                    reason: message.clone(),
                },
            )
            .await)
        }
    }
}

fn summary_plain(message: &str) -> String {
    message.lines().next().unwrap_or(message).to_string()
}

#[cfg(test)]
#[path = "command_gate_tests.rs"]
mod tests;
