//! 单次本机命令：参数、审查、进程监督与审计。
//!
//! 调用侧同步等待进程真实退出、硬超时或取消，保证工具终态覆盖全部本机进程副作用；
//! 同一模型批次的多个命令由统一调度器按资源约束并行执行。
use super::super::super::common::{boolish_arg, usize_arg};
use super::*;

#[cfg(test)]
mod tests;

/// max_output_chars 声明区间。
const MAX_OUTPUT_CHARS_MIN: usize = 1_000;
const MAX_OUTPUT_CHARS_MAX: usize = 32_000;

/// 执行与审计完成后返回结构化结果，退出码不得当作成功正文。
#[allow(clippy::too_many_arguments)]
pub(super) async fn run_local_zsh(
    args: &Value,
    workspace: PathBuf,
    chat_workspace: Option<ChatWorkspace>,
    workspace_id: String,
    exec_timeout_secs: u64,
    cancel_rx: Option<watch::Receiver<bool>>,
    review_context: crate::agent::rig_ext::review::RigReviewContext,
    app_handle: Option<tauri::AppHandle>,
) -> Result<String, ToolExecutionError> {
    let command = string_arg(args, "command")
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| ToolExecutionError::invalid_args("错误：必须提供非空 command"))?;
    let max_output_chars = usize_arg(args, "max_output_chars")
        .unwrap_or(MAX_RESULT_CHARS)
        .clamp(MAX_OUTPUT_CHARS_MIN, MAX_OUTPUT_CHARS_MAX);
    let tty = boolish_arg(args, "tty").unwrap_or(false);

    let working_directory = match args.get("working_directory") {
        None => None,
        Some(Value::String(path)) if !path.trim().is_empty() => Some(path.clone()),
        Some(_) => {
            return Err(ToolExecutionError::invalid_args(
                "错误：working_directory 必须是非空路径字符串",
            ))
        }
    };
    if let Some(reason) = blacklist_reason(&command) {
        command_history::record(
            &workspace_id,
            "local_zsh",
            "本地 zsh",
            &command,
            CommandHistoryStatus::Blocked,
            &format!("命中内置黑名单：{reason}"),
        );
        return Err(ToolExecutionError::refused(format!(
            "错误：local_zsh 已拦截命令：{reason}\n命令：{command}"
        )));
    }

    let session_id = workspace_id;
    // 审查载荷需要工作区绝对路径；workspace 随后被移入 spawn_blocking 闭包。
    let workspace_for_review = workspace.clone();
    let chat_for_paths = chat_workspace.clone();

    let paths_result = tokio::task::spawn_blocking(move || {
        paths::prepare(
            &workspace,
            chat_for_paths.as_ref(),
            working_directory.as_deref(),
        )
    })
    .await
    .map_err(|error| format!("错误：准备 local_zsh 目录失败：{error}"));

    let paths::ExecutionPaths {
        run_dir,
        audit_dir,
        temp_dir,
    } = match paths_result {
        Ok(Ok(paths)) => paths,
        Ok(Err(error)) | Err(error) => return Err(ToolExecutionError::other(error)),
    };

    // 安全审查门禁（fail-closed）：未配置审查 / 审查异常 / 判定不通过一律拒绝执行，
    // 并把「被拦截」写入 audit.json 审计。
    let mut review = match review_local_command(
        args,
        &review_context,
        &session_id,
        &workspace_for_review,
        &run_dir,
        &command,
    )
    .await
    {
        Ok(review) => review,
        Err(error) => {
            // 与黑名单/review-denied 路径一致：审查异常导致的阻断也登记台账。
            command_history::record(
                &session_id,
                "local_zsh",
                "本地 zsh",
                &command,
                CommandHistoryStatus::Blocked,
                &error,
            );
            let blocked = crate::ssh_tool::SshAuditReview {
                allowed: false,
                user_approved: false,
                reason: error.clone(),
            };
            return Err(ToolExecutionError::refused(
                blocked_command_response(
                    &run_dir,
                    &audit_dir,
                    &session_id,
                    &command,
                    blocked,
                    format!("错误：{error}"),
                )
                .await,
            ));
        }
    };
    if !review.allowed {
        // 需用户确认类拦截（原因带「需用户确认」标记）：统一走通用弹窗门禁。
        // 裁决结局必须区分——用户明确拒绝≠超时无人裁决：拒绝后引导重发等于
        // 让模型重试刚被用户否决的命令；等待期间取消按取消语义收口（取消
        // 不得改判为审查拦截）。
        let confirm_outcome = if crate::agent::rig_ext::review_confirm::needs_user_confirmation(
            &review.reason,
            &command,
            false,
        ) {
            Some(
                crate::agent::rig_ext::review_confirm::request_confirmation(
                    app_handle.as_ref(),
                    cancel_rx.clone(),
                    crate::agent::rig_ext::review_confirm::ConfirmRequest {
                        workspace_id: session_id.clone(),
                        tool: "local_zsh".to_string(),
                        target: "本地 zsh".to_string(),
                        command: command.clone(),
                        reason: review.reason.clone(),
                        elevated: false,
                    },
                )
                .await,
            )
        } else {
            None
        };
        match confirm_outcome {
            Some(crate::agent::rig_ext::review_confirm::ConfirmOutcome::Approved) => {
                // 用户确认放行：审计结论改标为经确认放行，并继续正常执行路径。
                review = crate::ssh_tool::SshAuditReview {
                    allowed: true,
                    user_approved: true,
                    reason: format!("安全审查未自动放行，经用户确认放行：{}", review.reason),
                };
            }
            Some(crate::agent::rig_ext::review_confirm::ConfirmOutcome::Cancelled) => {
                return Err(ToolExecutionError::cancelled(
                    "错误：等待用户确认期间本轮已取消，命令未执行。",
                ));
            }
            Some(crate::agent::rig_ext::review_confirm::ConfirmOutcome::Denied) => {
                command_history::record(
                    &session_id,
                    "local_zsh",
                    "本地 zsh",
                    &command,
                    CommandHistoryStatus::Blocked,
                    &format!("用户已明确拒绝执行：{}", review.reason),
                );
                // 用户明确拒绝同样落 audit.json（与超时/未弹窗口径一致）：拒绝
                // 是最需要留痕的裁决，取证链不得缺记。
                let denied_review = crate::ssh_tool::SshAuditReview {
                    allowed: false,
                    user_approved: false,
                    reason: format!("用户已明确拒绝执行：{}", review.reason),
                };
                return Err(ToolExecutionError::refused(
                    blocked_command_response(
                        &run_dir,
                        &audit_dir,
                        &session_id,
                        &command,
                        denied_review,
                        "错误：用户已明确拒绝执行该命令，不得重试或改写绕过。".to_string(),
                    )
                    .await,
                ));
            }
            Some(crate::agent::rig_ext::review_confirm::ConfirmOutcome::Timeout) | None => {
                command_history::record(
                    &session_id,
                    "local_zsh",
                    "本地 zsh",
                    &command,
                    CommandHistoryStatus::Blocked,
                    &review.reason,
                );
                let headline = crate::agent::ssh_review::with_confirm_guidance(
                    format!("错误：命令已被安全审查拦截：{}", review.reason),
                    &review.reason,
                );
                return Err(ToolExecutionError::refused(
                    blocked_command_response(
                        &run_dir,
                        &audit_dir,
                        &session_id,
                        &command,
                        review,
                        headline,
                    )
                    .await,
                ));
            }
        }
    }

    if cancel_rx
        .as_ref()
        .is_some_and(|rx| *rx.borrow() || rx.has_changed().is_err())
    {
        return Err(ToolExecutionError::cancelled(
            "错误：本机命令已取消，未启动进程",
        ));
    }

    let context = sessions::SupervisorContext {
        workspace_id: session_id.clone(),
        command: command.clone(),
        run_dir: run_dir.clone(),
        audit_dir: audit_dir.clone(),
        temp_dir,
        review: review.clone(),
        exec_timeout_secs,
        cancel_rx: cancel_rx.clone(),
        history_with_cwd: chat_workspace.is_some(),
    };
    let command_session = session_id.clone();
    let finished = crate::agent::rig_ext::r#loop::invocation::with_execution_guard(async move {
        let run = sessions::start_command(context, tty).map_err(ToolExecutionError::other)?;
        let finished = sessions::wait_for_completion(&run).await;
        sessions::reap(&run.run_id, &command_session);
        Ok::<sessions::FinishedRun, ToolExecutionError>(finished)
    })
    .await??;
    let text = render_command_result(
        &run_dir,
        &audit_dir,
        &command,
        &finished.stdout,
        &finished.stderr,
        finished.exit_code,
        finished.timed_out,
        finished.cancelled,
        finished.duration_ms,
        finished.output_truncated,
        Some(&review),
        command_contains_ssh(&command),
        &finished.history,
        max_output_chars,
    );
    classify_finished(&finished, text)
}

fn classify_finished(
    finished: &sessions::FinishedRun,
    text: String,
) -> Result<String, ToolExecutionError> {
    if let Some(audit_error) = &finished.audit_error {
        // 审计写失败只留痕，不得吞掉命令结果本身；取消优先。
        let text = format!("错误：命令已执行，但审计历史写入失败：{audit_error}\n\n{text}");
        if finished.cancelled {
            return Err(ToolExecutionError::cancelled(text));
        }
        return Err(ToolExecutionError::other(text)
            .with_code("audit_failed")
            .with_retryable(false));
    }
    if finished.cancelled {
        Err(ToolExecutionError::cancelled(text))
    } else if finished.timed_out {
        Err(ToolExecutionError::timeout(text).with_retryable(false))
    } else if finished.exit_code != Some(0) {
        Err(ToolExecutionError::other(text).with_code("command_failed"))
    } else {
        Ok(text)
    }
}
