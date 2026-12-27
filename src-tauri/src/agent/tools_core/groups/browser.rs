//! 浏览器业务工具组（`ToolGroup::Browser`）：真实打开内置浏览器并校验 URL / 本地路径权限。

use reqwest::Url;
use std::path::PathBuf;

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
        |ctx| async move {
                // 调度器已按工作区和敏感路径规则规范化 URL。
                let target = string_arg(&ctx.args, "url")
                    .ok_or_else(|| ToolError::new("错误：url 不能为空"))?;
                let app = ctx.deps.app_handle.clone().ok_or_else(|| {
                    ToolError::new("错误：浏览器需要桌面应用运行环境，当前调用无 AppHandle")
                })?;
                let manager = app.state::<BrowserManager>();
                let result = manager
                    .command(
                        app.clone(),
                        ctx.deps.workspace_id.clone(),
                        "open_url",
                        json!({ "url": target, "timeout": 30_000 }),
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
    let parsed = if has_url_scheme(&url) {
        let parsed = Url::parse(&url).map_err(|error| {
            ToolError::new(format!("错误：无效网址：{error}")).with_code("invalid_args")
        })?;
        match parsed.scheme() {
            "http" | "https" => return Ok(parsed.to_string()),
            "file" => Some(parsed),
            _ => return Err(ToolError::new(
                "错误：browser_open_url 仅支持 http/https 或授权目录内的 file:// URL，不支持该协议",
            )
            .with_code("invalid_args")),
        }
    } else {
        None
    };

    tokio::task::spawn_blocking(move || {
        let path = if parsed.is_some() {
            file_url::file_url_to_path(&url)
                .map_err(|e| ToolError::new(e).with_code("invalid_args"))?
                .to_string_lossy()
                .into_owned()
        } else {
            url
        };
        let resolved = resolve_path(&session_root, &extra_dirs, &path)
            .map_err(|e| ToolError::new(e).with_code("path_sandbox_denied"))?;
        if !resolved.is_file() {
            return Err(ToolError::new(format!(
                "错误：本地文件不存在或不是普通文件：{}",
                resolved.display()
            ))
            .with_code("path_sandbox_denied"));
        }
        // #、?、% 等文件名字符必须按路径段编码，不能拼接后再次被浏览器解释。
        let mut target = Url::from_file_path(resolved)
            .map_err(|_| ToolError::new("错误：无法将本地路径编码为 file URL"))?;
        if let Some(original) = parsed {
            target.set_query(original.query());
            target.set_fragment(original.fragment());
        }
        Ok(target.to_string())
    })
    .await
    .map_err(|e| ToolError::new(format!("错误：URL 路径校验任务失败：{e}")))?
}

fn has_url_scheme(raw: &str) -> bool {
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

    #[tokio::test]
    async fn local_url_encodes_filename_and_preserves_query_and_fragment() {
        let dir = crate::test_util::TempDirGuard::new("browser-encoded-file");
        let file = dir.path().join("页 #1%20?.html");
        std::fs::write(&file, "<p>ok</p>").unwrap();
        let root = dir.path().to_path_buf();
        let raw_url = resolve_target_url(
            file.to_string_lossy().into_owned(),
            root.clone(),
            Vec::new(),
        )
        .await
        .unwrap();
        let encoded = format!("{raw_url}?preview=true#title").replacen("file:", "FILE:", 1);
        let result = resolve_target_url(encoded, root, Vec::new()).await.unwrap();
        let parsed = Url::parse(&result).unwrap();
        assert_eq!(parsed.to_file_path().unwrap(), file.canonicalize().unwrap());
        assert_eq!(parsed.query(), Some("preview=true"));
        assert_eq!(parsed.fragment(), Some("title"));
    }

    #[tokio::test]
    async fn all_file_url_spellings_obey_protected_path_rules() {
        let dir = crate::test_util::TempDirGuard::new("browser-protected");
        let file = dir.path().join(".jkcodingagent/mcp.json");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "{}").unwrap();
        let raw = format!("FILE://{}", file.display());
        let error = resolve_target_url(raw, dir.path().to_path_buf(), Vec::new())
            .await
            .unwrap_err();
        assert_eq!(error.code.as_deref(), Some("path_sandbox_denied"));
    }
    #[test]
    fn url_scheme_detection_distinguishes_paths_from_urls() {
        use super::has_url_scheme;
        assert!(has_url_scheme("ftp://example.com/x"));
        assert!(has_url_scheme("https://example.com"));
        assert!(has_url_scheme("javascript:alert(1)"));
        assert!(!has_url_scheme("./a:b/file.txt"));
        assert!(has_url_scheme("a:b/file.txt"));
        assert!(!has_url_scheme("/tmp/plain-file"));
        assert!(!has_url_scheme("../../etc/passwd"));
    }
}
