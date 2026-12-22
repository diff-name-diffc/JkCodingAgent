//! 工具统一调度 Hook 机制。
//!
//! 每次工具调用经由 `ToolDispatcher` 统一按注册顺序执行：
//! 1. `before_call`（可放行 / 改写参数 / 拒绝拦截）
//! 2. 实际工具 handler 执行
//! 3. 成功或改写结果时执行 `after_call`；失败时先执行 `on_error` 再执行 `after_call`
//!
//! 内置标准 Hook：
//! - `AllowlistHook`：与 `ToolSurfacePolicy` 同源的运行期门禁
//! - `AuditLogHook`：脱敏审计日志（记录工具名、分组、耗时与成败）
//! - `PathSandboxHook`：本地路径参数沙箱预检（`sync_directory.source` / `edit_image.image_path` / `browser_open_url.url`）
//! - `SshSecurityReviewHook`：SSH / 远程命令执行前 fail-closed 安全审查门禁

use std::sync::Arc;
use std::time::Instant;

use async_trait::async_trait;
use serde_json::Value;

use super::surface::ToolSurfacePolicy;
use super::{BusinessToolDeps, ToolGroup, ToolOutput};
use crate::agent::ssh_review::command_gate::{authorize_ssh_command, SshCommandGateRequest};
use crate::agent::tool_error::ToolError;
use crate::shared::path::{boolish_arg, resolve_path, string_arg};
use crate::ssh_tool::SshAuditReview;

/// 单次工具调用上下文（贯穿 Hook 链与 handler 执行）。
pub struct ToolCallContext {
    pub tool_name: String,
    pub group: ToolGroup,
    pub deps: Arc<BusinessToolDeps>,
    pub args: Value,
    pub started_at: Instant,
    /// `SshSecurityReviewHook` 通过审查后写入，供 `ssh_exec` / `ssh_tmux_install` 审计记录复用。
    pub ssh_review: Option<SshAuditReview>,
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
            ssh_review: None,
        }
    }

    pub fn elapsed_ms(&self) -> u128 {
        self.started_at.elapsed().as_millis()
    }
}

/// `before_call` 的决策结果。
pub enum HookDecision {
    Continue,
    MutateArgs(Value),
    Deny(ToolError),
}

/// 工具运行调度 Hook 抽象。
#[async_trait]
pub trait ToolHook: Send + Sync {
    fn name(&self) -> &'static str;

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
    fn name(&self) -> &'static str {
        "allowlist"
    }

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
    fn name(&self) -> &'static str {
        "audit_log"
    }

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
            error.message()
        );
    }
}

/// 本地路径沙箱预检 Hook：防止越界或访问受保护敏感目录（SSH 凭据 / 全局库 / mcp.json）。
pub struct PathSandboxHook;

#[async_trait]
impl ToolHook for PathSandboxHook {
    fn name(&self) -> &'static str {
        "path_sandbox"
    }

    async fn before_call(&self, ctx: &mut ToolCallContext) -> HookDecision {
        let raw_path = match ctx.tool_name.as_str() {
            "sync_directory" => string_arg(&ctx.args, "source"),
            "edit_image" => {
                string_arg(&ctx.args, "image_path").filter(|p| !p.starts_with("chat-image://"))
            }
            "browser_open_url" => string_arg(&ctx.args, "url").and_then(|url| {
                if url.starts_with("file://") || url.starts_with("file:") {
                    super::file_url::file_url_to_path(&url)
                        .ok()
                        .map(|p| p.to_string_lossy().into_owned())
                } else if has_url_scheme(&url) {
                    None
                } else {
                    Some(url)
                }
            }),
            _ => None,
        };
        if let Some(raw) = raw_path {
            let trimmed = raw.strip_prefix("file://").unwrap_or(&raw);
            if let Err(err) = resolve_path(
                &ctx.deps.session_root,
                true,
                &ctx.deps.extra_allowed_dirs,
                trimmed,
            ) {
                return HookDecision::Deny(ToolError::new(err).with_code("path_sandbox_denied"));
            }
        }
        HookDecision::Continue
    }
}

/// SSH 安全审查门禁 Hook：拦截高危远端命令（fail-closed）。
pub struct SshSecurityReviewHook;

#[async_trait]
impl ToolHook for SshSecurityReviewHook {
    fn name(&self) -> &'static str {
        "ssh_security_review"
    }

    async fn before_call(&self, ctx: &mut ToolCallContext) -> HookDecision {
        // ssh_tmux_install 在 handler 内先做免审只读预检，确认未安装后再对真实安装脚本走本门禁。
        let (server_id, command, elevate, stdin, screen_context) = match ctx.tool_name.as_str() {
            "ssh_exec" => {
                let Some(server_id) = string_arg(&ctx.args, "server_id") else {
                    return HookDecision::Continue;
                };
                let Some(command) = string_arg(&ctx.args, "command") else {
                    return HookDecision::Continue;
                };
                let elevate = boolish_arg(&ctx.args, "sudo").unwrap_or(false);
                let stdin = string_arg(&ctx.args, "stdin");
                (server_id, command, elevate, stdin, None)
            }
            "ssh_term_open" => {
                let (Some(server_id), Some(command)) = (
                    string_arg(&ctx.args, "server_id"),
                    string_arg(&ctx.args, "command").filter(|c| !c.trim().is_empty()),
                ) else {
                    return HookDecision::Continue;
                };
                (server_id, command, false, None, None)
            }
            "ssh_term_send" => {
                let (Some(term_id), Some(text)) = (
                    string_arg(&ctx.args, "term_id"),
                    string_arg(&ctx.args, "text").filter(|t| !t.is_empty()),
                ) else {
                    return HookDecision::Continue;
                };
                let Some(server_id) = ctx.deps.term_registry.server_of(&term_id) else {
                    return HookDecision::Deny(
                        ToolError::new(format!("错误：终端会话不存在或已关闭：{term_id}"))
                            .with_code("term_not_found"),
                    );
                };
                let screen = ctx.deps.term_registry.screen_context_of(&term_id);
                (server_id, text, false, None, screen)
            }
            "sync_directory" => {
                let req: crate::ssh_tool::sync::SyncDirectory =
                    match serde_json::from_value(ctx.args.clone()) {
                        Ok(r) => r,
                        Err(e) => {
                            return HookDecision::Deny(ToolError::new(format!(
                                "错误：sync_directory 参数无效：{e}"
                            )))
                        }
                    };
                if let Err(e) = req.validate() {
                    return HookDecision::Deny(ToolError::new(format!("错误：{e}")));
                }
                let server_id = req.ssh_profile.clone();
                let summary = req.command_description();
                (server_id, summary, false, None, None)
            }
            _ => return HookDecision::Continue,
        };

        match authorize_ssh_command(SshCommandGateRequest {
            manager: &ctx.deps.ssh_manager,
            workspace: &ctx.deps.session_root,
            workspace_id: &ctx.deps.workspace_id,
            session_title: "",
            server_id: &server_id,
            session_id: &ctx.deps.workspace_id,
            tool_name: &ctx.tool_name,
            command: &command,
            stdin,
            elevate,
            args: &ctx.args,
            screen_context,
            review_context: &ctx.deps.review_context,
            cancel_rx: None,
        })
        .await
        {
            Ok(review) => {
                ctx.ssh_review = review;
                HookDecision::Continue
            }
            Err(error) => HookDecision::Deny(error),
        }
    }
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
