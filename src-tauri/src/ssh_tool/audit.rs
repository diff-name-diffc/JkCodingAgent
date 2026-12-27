use std::path::{Path, PathBuf};

use chrono::Utc;

use super::{CommandFailure, SshAuditRecord, SshExecResult, SshSessionManager};

/// 单条审计记录里 stdout / stderr 各自保留的最大字符数（头尾各半）。
/// 完整输出仍随工具结果返回；这里只限制审计文件的落盘体积。
pub(super) const AUDIT_OUTPUT_CHARS: usize = 8_000;

impl SshSessionManager {
    /// 终端操作没有 exec 退出码，单独记录活动摘要。
    pub(crate) async fn record_activity(
        &self,
        workspace_path: PathBuf,
        workspace_id: String,
        server_id: String,
        command: String,
    ) -> Result<(), String> {
        let ssh_db = self.db.clone();
        tokio::task::spawn_blocking(move || {
            let record = SshAuditRecord {
                created_at: Utc::now().to_rfc3339(),
                workspace_path: normalize_project_key(&workspace_path),
                session_id: workspace_id.clone(),
                workspace_id,
                session_title: String::new(),
                server_id,
                command,
                exit_code: None,
                stdout: String::new(),
                stderr: String::new(),
                duration_ms: None,
                truncated: false,
                interactive_blocked: false,
                prompt_hint: None,
                elevated: false,
                error: None,
            };
            ssh_db.append_audit_record(&record)
        })
        .await
        .map_err(|error| error.to_string())?
    }
}

impl SshAuditRecord {
    #[allow(clippy::too_many_arguments)]
    pub(super) fn from_execution(
        workspace_path: &Path,
        workspace_id: String,
        session_title: String,
        server_id: String,
        session_id: String,
        command: String,
        result: &Result<SshExecResult, CommandFailure>,
        elevated_requested: bool,
    ) -> Self {
        match result {
            Ok(output) => Self {
                created_at: Utc::now().to_rfc3339(),
                workspace_path: normalize_project_key(workspace_path),
                workspace_id,
                session_title,
                server_id,
                session_id,
                command,
                exit_code: Some(output.exit_code),
                stdout: truncate_for_audit(&output.stdout),
                stderr: truncate_for_audit(&output.stderr),
                duration_ms: Some(output.duration_ms),
                truncated: output.truncated,
                interactive_blocked: output.interactive_blocked,
                prompt_hint: output.prompt_hint.clone(),
                elevated: output.elevated,
                error: None,
            },
            // 失败路径同样按请求意图标记提权：命令可能已在远端以 root 执行
            // （ExternalStateUnknown 等），审计不得丢失 sudo 提权这一安全标记。
            Err(failure) => Self {
                created_at: Utc::now().to_rfc3339(),
                workspace_path: normalize_project_key(workspace_path),
                workspace_id,
                session_title,
                server_id,
                session_id,
                command,
                exit_code: None,
                stdout: String::new(),
                stderr: String::new(),
                duration_ms: None,
                truncated: false,
                interactive_blocked: false,
                prompt_hint: None,
                elevated: elevated_requested,
                error: Some(sanitize_error_text(&failure.message)),
            },
        }
    }
}

/// 审计落盘只保留头尾各半的输出，防止单条大输出把审计文件撑大；
/// 完整输出仍随工具结果返回给调用方。
pub(super) fn truncate_for_audit(text: &str) -> String {
    let total = text.chars().count();
    if total <= AUDIT_OUTPUT_CHARS {
        return text.to_string();
    }
    let half = AUDIT_OUTPUT_CHARS / 2;
    let head: String = text.chars().take(half).collect();
    let tail: String = text.chars().skip(total - half).collect();
    format!(
        "{head}\n…[审计输出已截断，省略 {} 字符]…\n{tail}",
        total - half * 2
    )
}

pub(super) fn normalize_project_key(project_path: &Path) -> String {
    project_path
        .canonicalize()
        .unwrap_or_else(|_| project_path.to_path_buf())
        .to_string_lossy()
        .into_owned()
}

pub(super) fn sanitize_ssh_error(prefix: &str, error: russh::Error) -> String {
    format!("{prefix}：{}", sanitize_error_text(&error.to_string()))
}

pub(super) fn sanitize_error_text(error: &str) -> String {
    error
        .replace("password", "[redacted]")
        .replace("Password", "[redacted]")
        .replace("PASSWORD", "[redacted]")
        .replace("passphrase", "[redacted]")
        .replace("Passphrase", "[redacted]")
        .replace("PASSPHRASE", "[redacted]")
}
