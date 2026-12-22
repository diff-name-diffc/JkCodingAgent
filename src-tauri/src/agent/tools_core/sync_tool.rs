//! `sync_directory` 执行与 SSH 审计落盘（审查门禁由 `SshSecurityReviewHook` 前置完成）。

use serde_json::Value;

use crate::agent::command_history::{self, CommandHistoryStatus};
use crate::agent::tool_error::ToolError;
use crate::agent::tools_core::{BusinessToolDeps, ToolOutput};
use crate::shared::path::resolve_path;
use crate::ssh_tool::sync::{SyncDirectory, SyncResult};
use crate::ssh_tool::{SshAuditRecord, SshAuditReview};

pub(crate) async fn run(
    deps: &BusinessToolDeps,
    args: &Value,
    review: Option<SshAuditReview>,
) -> Result<ToolOutput, ToolError> {
    let mut request: SyncDirectory = serde_json::from_value(args.clone())
        .map_err(|e| ToolError::new(format!("错误：sync_directory 参数无效：{e}")))?;
    request
        .validate()
        .map_err(|e| ToolError::new(format!("错误：{e}")))?;

    let workspace = deps.session_root.clone();
    let extra = deps.extra_allowed_dirs.clone();
    let raw_source = request.source.clone();
    let source =
        tokio::task::spawn_blocking(move || resolve_path(&workspace, true, &extra, &raw_source))
            .await
            .map_err(|e| ToolError::new(format!("错误：解析源目录任务失败：{e}")))?
            .map_err(ToolError::new)?;
    let source_str = source
        .to_str()
        .ok_or_else(|| ToolError::new("错误：源目录路径包含非 UTF-8 字符"))?
        .to_string();
    request.source = source_str;
    let command_desc = request.command_description();

    let server = deps
        .ssh_manager
        .server_config_async(request.ssh_profile.clone())
        .await
        .map_err(|e| ToolError::new(format!("错误：{e}")))?;

    let result = deps
        .ssh_manager
        .sync_directory(server, request.clone(), source, None)
        .await;
    let record = sync_audit_record(
        &deps.session_root,
        &deps.workspace_id,
        &request,
        command_desc.clone(),
        review,
        &result,
    );
    let audit_error = deps.ssh_manager.append_sync_audit(record).await.err();

    command_history::record(
        &deps.workspace_id,
        "sync_directory",
        &request.ssh_profile,
        &command_desc,
        CommandHistoryStatus::Executed,
        &match &result {
            Ok(r) => format!(
                "rsync exit={:?} cancelled={} dry_run={}",
                r.exit_code, r.cancelled, r.dry_run
            ),
            Err(e) => format!("失败：{e}"),
        },
    );

    match result {
        Ok(mut r) => {
            r.audit_error = audit_error;
            ToolOutput::json_pretty(&r)
        }
        Err(error) => Err(ToolError::new(match audit_error {
            Some(audit) => format!("错误：{error}；写入 SSH 审计失败：{audit}"),
            None => format!("错误：{error}"),
        })),
    }
}

fn sync_audit_record(
    workspace: &std::path::Path,
    workspace_id: &str,
    request: &SyncDirectory,
    command: String,
    review: Option<SshAuditReview>,
    result: &Result<SyncResult, String>,
) -> SshAuditRecord {
    let output = result.as_ref().ok();
    SshAuditRecord {
        created_at: chrono::Utc::now().to_rfc3339(),
        workspace_path: workspace.to_string_lossy().into_owned(),
        workspace_id: workspace_id.to_string(),
        session_title: String::new(),
        server_id: request.ssh_profile.clone(),
        session_id: workspace_id.to_string(),
        command,
        exit_code: output.and_then(|r| r.exit_code),
        stdout: output
            .map(|r| r.stdout.chars().take(8000).collect())
            .unwrap_or_default(),
        stderr: output
            .map(|r| r.stderr.chars().take(8000).collect())
            .unwrap_or_default(),
        duration_ms: output.map(|r| u128::from(r.duration_ms)),
        truncated: output.is_some_and(|r| {
            r.truncated || r.stdout.chars().count() > 8000 || r.stderr.chars().count() > 8000
        }),
        review,
        interactive_blocked: false,
        prompt_hint: None,
        elevated: false,
        error: result.as_ref().err().cloned().or_else(|| {
            output.and_then(|r| {
                if r.cancelled {
                    Some("同步已取消".to_string())
                } else if r.timed_out {
                    Some("同步超时".to_string())
                } else if r.exit_code != Some(0) {
                    Some(format!("rsync 非零退出：{:?}", r.exit_code))
                } else {
                    None
                }
            })
        }),
    }
}
