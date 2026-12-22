//! 浏览器业务工具组（`ToolGroup::Browser`）：真实打开内置浏览器并校验 URL / 本地路径权限。

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::json;
use tauri::Manager;

use crate::agent::tool_error::ToolError;
use crate::agent::tools_core::dispatcher::ToolDispatcher;
use crate::agent::tools_core::{file_url, BusinessToolSpec, ToolGroup, ToolOutput};
use crate::browser::BrowserManager;
use crate::shared::path::{resolve_path, string_arg};

pub(super) fn register(dispatcher: &mut ToolDispatcher) {
    dispatcher.register_tool(
        BusinessToolSpec {
            name: "browser_open_url",
            group: ToolGroup::Browser,
            description: "在当前会话的内置浏览器界面打开并展示指定网址。支持 http://、https:// 或当前会话目录/授权工程目录内的 file:// URL（其他协议如 ftp:// 会明确拒绝）。此工具只打开页面，不读取网页或执行交互。",
            input_schema: json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "url": { "type": "string", "description": "要打开的 http(s) 网址或授权范围内的 file:// URL / 本地路径" }
                },
                "required": ["url"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let raw = string_arg(&ctx.args, "url")
                    .ok_or_else(|| ToolError::new("错误：url 不能为空"))?;
                let target = resolve_target_url(
                    raw,
                    ctx.deps.session_root.clone(),
                    ctx.deps.extra_allowed_dirs.clone(),
                )
                .await?;
                let app = ctx.deps.app_handle.clone().ok_or_else(|| {
                    ToolError::new("错误：浏览器需要桌面应用运行环境，当前调用无 AppHandle")
                })?;
                let manager = app.state::<BrowserManager>();
                let project_path = ctx.deps.session_root.to_string_lossy().into_owned();
                let result = manager
                    .command_with_cancellation(
                        app.clone(),
                        ctx.deps.workspace_id.clone(),
                        project_path,
                        "open_url",
                        json!({ "url": target, "timeout": 30_000 }),
                        None,
                        Duration::from_secs(180),
                    )
                    .await
                    .map_err(|error| {
                        if error.starts_with("[cancelled]") {
                            ToolError::cancelled(format!("错误：{error}"))
                        } else if error.starts_with("[timeout]") {
                            ToolError::new(format!("错误：{error}")).with_code("timeout")
                        } else {
                            ToolError::new(format!("错误：{error}"))
                        }
                    })?;
                ToolOutput::json_pretty(&json!({ "opened": true, "result": result }))
            })
        },
    );
}

pub(crate) async fn resolve_target_url(
    raw: String,
    session_root: PathBuf,
    extra_dirs: Vec<PathBuf>,
) -> Result<String, ToolError> {
    let url = raw.trim().to_string();
    if url.is_empty() {
        return Err(ToolError::new("错误：URL 不能为空").with_code("invalid_args"));
    }
    if url.starts_with("http://") || url.starts_with("https://") {
        return Ok(url);
    }

    if has_scheme_prefix(&url) && !url.to_ascii_lowercase().starts_with("file:") {
        return Err(ToolError::new(
            "错误：browser_open_url 仅支持 http/https 或授权目录内的 file:// URL，不支持该协议",
        )
        .with_code("invalid_args"));
    }

    let root = session_root.clone();
    let extra = extra_dirs.clone();
    tokio::task::spawn_blocking(move || {
        let resolved = if url.to_ascii_lowercase().starts_with("file:") {
            file_url::file_url_to_path(&url)
                .map_err(|e| ToolError::new(e).with_code("invalid_args"))?
        } else {
            let stripped = url.strip_prefix("file://").unwrap_or(&url);
            resolve_path(&session_root, true, &extra_dirs, stripped)
                .map_err(|e| ToolError::new(e).with_code("path_sandbox_denied"))?
        };
        ensure_local_path_allowed(&resolved, &root, &extra)
    })
    .await
    .map_err(|e| ToolError::new(format!("错误：URL 路径校验任务失败：{e}")))?
}

fn ensure_local_path_allowed(
    path: &Path,
    session_root: &Path,
    extra_dirs: &[PathBuf],
) -> Result<String, ToolError> {
    let canonical = path.canonicalize().map_err(|e| {
        ToolError::new(format!(
            "错误：本地路径不存在或无法访问（{}）：{e}",
            path.display()
        ))
        .with_code("path_sandbox_denied")
    })?;
    let root_ok = session_root
        .canonicalize()
        .ok()
        .is_some_and(|r| canonical.starts_with(r));
    let extra_ok = extra_dirs.iter().any(|d| {
        d.canonicalize()
            .ok()
            .is_some_and(|base| canonical.starts_with(base))
    });
    if !root_ok && !extra_ok {
        return Err(ToolError::new(format!(
            "错误：禁止打开工作区与授权目录之外的本地文件：{}",
            canonical.display()
        ))
        .with_code("path_sandbox_denied"));
    }
    Ok(format!("file://{}", canonical.display()))
}

fn has_scheme_prefix(raw: &str) -> bool {
    let Some(colon) = raw.find(':') else {
        return false;
    };
    let head = &raw[..colon];
    !head.is_empty()
        && head.starts_with(|c: char| c.is_ascii_alphabetic())
        && head
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn rejects_non_http_schemes_instead_of_treating_them_as_paths() {
        let dir = crate::test_util::TempDirGuard::new("browser-scheme-test");
        let err = resolve_target_url(
            "ftp://example.com/x".to_string(),
            dir.path().to_path_buf(),
            Vec::new(),
        )
        .await
        .expect_err("ftp must be rejected");
        assert_eq!(err.code.as_deref(), Some("invalid_args"));
        assert!(err.message.contains("仅支持"));

        let js_err = resolve_target_url(
            "javascript:alert(1)".to_string(),
            dir.path().to_path_buf(),
            Vec::new(),
        )
        .await
        .expect_err("javascript scheme must be rejected");
        assert_eq!(js_err.code.as_deref(), Some("invalid_args"));
    }

    #[tokio::test]
    async fn allows_local_files_only_inside_authorized_roots() {
        let dir = crate::test_util::TempDirGuard::new("browser-local-file-test");
        let html = dir.path().join("page.html");
        std::fs::write(&html, "<h1>ok</h1>").unwrap();
        let url = resolve_target_url(
            html.to_string_lossy().into_owned(),
            dir.path().to_path_buf(),
            Vec::new(),
        )
        .await
        .expect("in-workspace file allowed");
        assert!(url.starts_with("file://"));

        let outside = resolve_target_url(
            "file:///etc/hosts".to_string(),
            dir.path().to_path_buf(),
            Vec::new(),
        )
        .await
        .expect_err("outside file rejected");
        assert_eq!(outside.code.as_deref(), Some("path_sandbox_denied"));
    }
}
