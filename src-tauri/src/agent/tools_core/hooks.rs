//! 工具统一调度 Hook 机制。
//!
//! 每次工具调用经由 `ToolDispatcher` 统一按注册顺序执行：
//! 1. `before_call`（放行或拒绝拦截；拒绝时短路 handler）
//! 2. 实际工具 handler 执行
//! 3. 失败（含拒绝）先正序执行 `on_error`，随后统一逆序执行 `after_call`
//!
//! 内置标准 Hook：
//! - `AllowlistHook`：与 `ToolSurfacePolicy` 同源的运行期门禁
//! - `AuditLogHook`：脱敏审计日志（记录工具名、分组、耗时与成败）
//! - `PathSandboxHook`：本地路径参数沙箱预检（`sync_directory.source` / `edit_image.image_path` / `browser_open_url.url`）

use std::sync::Arc;
use std::time::Instant;

use async_trait::async_trait;
use serde_json::Value;

use super::surface::ToolSurfacePolicy;
use super::{BusinessToolDeps, ToolGroup, ToolOutput};
use crate::agent::tool_error::ToolError;
use crate::shared::path::{resolve_path, string_arg};

/// 单次工具调用上下文（贯穿 Hook 链与 handler 执行）。
#[derive(Clone)]
pub struct ToolCallContext {
    pub tool_name: String,
    pub group: ToolGroup,
    pub deps: Arc<BusinessToolDeps>,
    pub args: Value,
    pub started_at: Instant,
}

impl ToolCallContext {
    pub fn new(
        tool_name: String,
        group: ToolGroup,
        deps: Arc<BusinessToolDeps>,
        args: Value,
    ) -> Self {
        Self {
            tool_name,
            group,
            deps,
            args,
            started_at: Instant::now(),
        }
    }

    pub fn elapsed_ms(&self) -> u128 {
        self.started_at.elapsed().as_millis()
    }
}

/// `before_call` 的决策结果。
pub enum HookDecision {
    Continue,
    Deny(ToolError),
}

/// 工具运行调度 Hook 抽象。
#[async_trait]
pub trait ToolHook: Send + Sync {
    async fn before_call(&self, _ctx: &mut ToolCallContext) -> HookDecision {
        HookDecision::Continue
    }

    async fn after_call(
        &self,
        _ctx: &ToolCallContext,
        _result: &mut Result<ToolOutput, ToolError>,
    ) {
    }

    async fn on_error(&self, _ctx: &ToolCallContext, _error: &ToolError) {}
}

/// 与 `SubmitTurn` 工具面同源的运行期门禁 Hook。
pub struct AllowlistHook {
    policy: ToolSurfacePolicy,
}

impl AllowlistHook {
    pub fn new(policy: ToolSurfacePolicy) -> Self {
        Self { policy }
    }
}

#[async_trait]
impl ToolHook for AllowlistHook {
    async fn before_call(&self, ctx: &mut ToolCallContext) -> HookDecision {
        if self.policy.allows(ctx.group, &ctx.tool_name) {
            HookDecision::Continue
        } else {
            HookDecision::Deny(
                ToolError::new(format!(
                    "错误：当前回合工具面未启用工具 `{}`（分组 `{}`）",
                    ctx.tool_name,
                    ctx.group.as_str()
                ))
                .with_code("tool_disabled"),
            )
        }
    }
}

/// 脱敏审计日志 Hook（只记录工具名、分组、耗时、成败，不打印凭据或大参数）。
pub struct AuditLogHook;

#[async_trait]
impl ToolHook for AuditLogHook {
    async fn after_call(&self, ctx: &ToolCallContext, result: &mut Result<ToolOutput, ToolError>) {
        let status = if result.is_ok() { "ok" } else { "err" };
        eprintln!(
            "[tool-dispatch] group={} tool={} status={} elapsed_ms={}",
            ctx.group.as_str(),
            ctx.tool_name,
            status,
            ctx.elapsed_ms()
        );
    }

    async fn on_error(&self, ctx: &ToolCallContext, error: &ToolError) {
        eprintln!(
            "[tool-dispatch] group={} tool={} error={}",
            ctx.group.as_str(),
            ctx.tool_name,
            error.code.as_deref().unwrap_or("tool_error")
        );
    }
}

/// 本地路径沙箱预检 Hook：防止越界或访问受保护敏感目录（SSH 凭据 / 全局库 / mcp.json）。
pub struct PathSandboxHook;

#[async_trait]
impl ToolHook for PathSandboxHook {
    async fn before_call(&self, ctx: &mut ToolCallContext) -> HookDecision {
        let key = match ctx.tool_name.as_str() {
            "sync_directory" => "source",
            "edit_image" => "image_path",
            "browser_open_url" => "url",
            _ => return HookDecision::Continue,
        };
        let Some(raw) = string_arg(&ctx.args, key) else {
            return HookDecision::Deny(ToolError::new(format!("错误：缺少必填参数 {key}")));
        };
        if key == "image_path" && raw.starts_with("chat-image://") {
            return HookDecision::Continue;
        }
        let root = ctx.deps.session_root.clone();
        let extra = ctx.deps.extra_allowed_dirs.clone();
        let result = if key == "url" {
            super::groups::browser::resolve_target_url(raw, root, extra).await
        } else {
            let task = tokio::task::spawn_blocking(move || {
                let path = if raw
                    .get(..5)
                    .is_some_and(|scheme| scheme.eq_ignore_ascii_case("file:"))
                {
                    super::file_url::file_url_to_path(&raw)?
                        .to_string_lossy()
                        .into_owned()
                } else {
                    raw
                };
                if path.trim().is_empty() {
                    return Err(format!("错误：{key} 不能为空"));
                }
                resolve_path(&root, true, &extra, &path).and_then(|resolved| {
                    resolved
                        .into_os_string()
                        .into_string()
                        .map_err(|_| "错误：本地路径包含非 UTF-8 字符".to_string())
                })
            })
            .await;
            match task {
                Ok(result) => {
                    result.map_err(|e| ToolError::new(e).with_code("path_sandbox_denied"))
                }
                Err(error) => Err(ToolError::new(format!(
                    "错误：本地路径校验任务失败：{error}"
                ))),
            }
        };
        match result {
            Ok(normalized) => {
                ctx.args[key] = Value::String(normalized);
                HookDecision::Continue
            }
            Err(error) => HookDecision::Deny(error),
        }
    }
}

pub(super) fn has_url_scheme(raw: &str) -> bool {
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
    use super::has_url_scheme;

    #[test]
    fn url_scheme_detection_distinguishes_paths_from_urls() {
        assert!(has_url_scheme("ftp://example.com/x"));
        assert!(has_url_scheme("https://example.com"));
        assert!(has_url_scheme("javascript:alert(1)"));
        assert!(!has_url_scheme("./a:b/file.txt"));
        assert!(has_url_scheme("a:b/file.txt"));
        assert!(!has_url_scheme("/tmp/plain-file"));
        assert!(!has_url_scheme("../../etc/passwd"));
    }
}
