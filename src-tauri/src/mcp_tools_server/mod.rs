//! 业务工具 MCP Server 抽象层（基于 `rmcp` `ServerHandler` + 进程内 Streamable HTTP 宿主）。
//!
//! 所有业务工具均通过 `ToolDispatcher` + `ToolHook` 管线统一调度，
//! 并支持通过 `ToolSurfacePolicy` 在 `SubmitTurn` 时按需控制工具面。
//! 当经 `tnbs-agent` 内核调用时，从 `context.meta`（`params._meta.tnbs`）动态提取当前线程的
//! `workspace_id`、`session_root` 与 `extra_allowed_dirs`。

pub mod http_host;

use std::path::PathBuf;
use std::sync::Arc;

use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, ListToolsResult,
    PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
};
use rmcp::service::RequestContext;
use rmcp::{ErrorData as McpError, RoleServer, ServerHandler};
use serde_json::Value;

use crate::agent::review_gate::ToolReviewContext;
use crate::agent::tool_policy::ToolTimeoutDefaults;
use crate::agent::tools_core::{
    BusinessToolDeps, McpTurnToolFilter, ToolDispatcher, ToolSurfacePolicy,
};

pub use http_host::BusinessMcpHttpHost;

#[derive(Clone)]
pub struct BusinessToolsMcpServer {
    deps: Arc<BusinessToolDeps>,
    dispatcher: Arc<ToolDispatcher>,
}

impl BusinessToolsMcpServer {
    /// 全量业务工具面（所有分组 + 标准 Hook 链）。
    pub fn new(deps: Arc<BusinessToolDeps>) -> Self {
        Self::for_surface(deps, ToolSurfacePolicy::all())
    }

    /// 按需工具面（针对单次 `SubmitTurn` 的分组 / 工具白名单与禁用表）。
    pub fn for_surface(deps: Arc<BusinessToolDeps>, surface: ToolSurfacePolicy) -> Self {
        Self {
            deps,
            dispatcher: Arc::new(ToolDispatcher::with_default_groups(surface)),
        }
    }

    /// 注入自定义 `ToolDispatcher`（用于扩展自定义 Hook 或单测）。
    pub fn with_dispatcher(deps: Arc<BusinessToolDeps>, dispatcher: Arc<ToolDispatcher>) -> Self {
        Self { deps, dispatcher }
    }

    /// 输出与当前工具面一致的 `SubmitTurn` `McpServer.{enabled_tools, disabled_tools}` 快照。
    pub fn mcp_turn_filter(&self) -> McpTurnToolFilter {
        self.dispatcher.mcp_turn_filter()
    }

    /// 仅返回当前 `ToolSurfacePolicy` 允许暴露给内核的 MCP Tool 清单。
    pub fn tools_list(&self) -> Vec<Tool> {
        self.dispatcher
            .visible_specs()
            .into_iter()
            .map(|spec| {
                let schema_map = spec.input_schema.as_object().cloned().unwrap_or_default();
                Tool::new(spec.name, spec.description, Arc::new(schema_map))
            })
            .collect()
    }

    /// 基于内核注入的 `params._meta.tnbs`（`thread_id` + `extensions`）动态派生单次调用依赖。
    fn resolve_call_deps(&self, meta_val: Option<Value>) -> Arc<BusinessToolDeps> {
        let mut deps = (*self.deps).clone();
        let mut review_config = None;
        if let Ok(settings) = deps.db.get_settings_v2() {
            deps.tool_timeouts = ToolTimeoutDefaults::from(&settings.tool_timeouts);
            if settings.review.is_configured() {
                review_config = Some(settings.review);
            }
        }

        let mut auto_approve = false;
        let tnbs = meta_val.as_ref().and_then(|v| v.get("tnbs"));
        if let Some(tnbs) = tnbs {
            if let Some(thread_id) = tnbs.get("thread_id").and_then(Value::as_str) {
                if !thread_id.trim().is_empty() {
                    deps.workspace_id = thread_id.trim().to_string();
                }
            }
            if let Some(ext) = tnbs.get("extensions") {
                if let Some(ws) = ext.get("workspace_id").and_then(Value::as_str) {
                    if !ws.trim().is_empty() {
                        deps.workspace_id = ws.trim().to_string();
                    }
                }
                if let Some(root) = ext.get("session_root").and_then(Value::as_str) {
                    if !root.trim().is_empty() {
                        let path = PathBuf::from(root);
                        let _ = std::fs::create_dir_all(&path);
                        deps.session_root = path;
                    }
                }
                if let Some(extra_json) = ext.get("extra_allowed_dirs").and_then(Value::as_str) {
                    if let Ok(paths) = serde_json::from_str::<Vec<String>>(extra_json) {
                        deps.extra_allowed_dirs = paths.into_iter().map(PathBuf::from).collect();
                    }
                }
                auto_approve = meta_bool(ext.get("auto_approve"));
            }
        }

        deps.review_context = ToolReviewContext {
            config: review_config,
            auto_approve,
            user_task: String::new(),
        };
        Arc::new(deps)
    }
}

impl ServerHandler for BusinessToolsMcpServer {
    fn get_info(&self) -> ServerConfig {
        let mut config = ServerConfig::default().with_instructions(
            "JKCodingAgent 业务工具 MCP 服务：按分组提供 SSH 运维、交互终端、日志快照、多媒体与浏览器控制工具；本地代码执行与文件操作由内核原生提供。",
        );
        config.capabilities = ServerCapabilities::builder().enable_tools().build();
        config
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        Ok(ListToolsResult::with_all_items(self.tools_list()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        let args = Value::Object(request.arguments.unwrap_or_default());
        let meta_val = serde_json::to_value(&context.meta).ok();
        let call_deps = self.resolve_call_deps(meta_val);
        let result = match self
            .dispatcher
            .dispatch(call_deps, request.name.as_ref(), args)
            .await
        {
            Ok(output) => {
                let mut blocks = vec![ContentBlock::text(output.text)];
                for image in output.images {
                    blocks.push(ContentBlock::image(image.base64_data, image.mime_type));
                }
                CallToolResult::success(blocks)
            }
            Err(error) => CallToolResult::error(vec![ContentBlock::text(error.message)]),
        };
        Ok(CallToolResponse::from(result))
    }
}

fn meta_bool(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => s.eq_ignore_ascii_case("true"),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn meta_bool_accepts_string_and_bool_true_only() {
        assert!(meta_bool(Some(&json!("true"))));
        assert!(meta_bool(Some(&json!(true))));
        assert!(!meta_bool(Some(&json!("false"))));
        assert!(!meta_bool(Some(&json!("1"))));
        assert!(!meta_bool(None));
    }
}

#[cfg(test)]
mod deps_tests {
    use super::*;
    use crate::agent::log_snapshot::LogSnapshotManager;
    use crate::agent::tools_core::BusinessToolDeps;
    use crate::ssh_tool::term::TermSessionRegistry;
    use crate::ssh_tool::SshSessionManager;
    use crate::test_util::TempDirGuard;
    use serde_json::json;

    fn make_server(dir: &TempDirGuard) -> BusinessToolsMcpServer {
        let db = crate::agent::db::DispatcherDb::new(dir.path().join("mcp.sqlite3")).unwrap();
        let deps = Arc::new(BusinessToolDeps {
            workspace_id: "template-ws".to_string(),
            session_root: dir.path().join("template-session"),
            extra_allowed_dirs: Vec::new(),
            db: db.clone(),
            ssh_manager: SshSessionManager::new(db.pool()),
            log_snapshots: LogSnapshotManager::new(),
            term_registry: TermSessionRegistry::new(),
            review_context: ToolReviewContext::disabled(),
            tool_timeouts: ToolTimeoutDefaults::default(),
            app_handle: None,
        });
        BusinessToolsMcpServer::new(deps)
    }

    #[test]
    fn resolve_call_deps_derives_workspace_dirs_and_auto_approve_from_tnbs_meta() {
        let dir = TempDirGuard::new("mcp-deps-meta");
        let server = make_server(&dir);
        let new_root = dir.path().join("thread-session");
        let meta = json!({
            "tnbs": {
                "thread_id": "thread-1",
                "extensions": {
                    "workspace_id": "ws-override",
                    "session_root": new_root.to_string_lossy(),
                    "extra_allowed_dirs": serde_json::to_string(&vec!["/tmp/a", "/tmp/b"]).unwrap(),
                    "auto_approve": "true"
                }
            }
        });
        let resolved = server.resolve_call_deps(Some(meta));
        assert_eq!(resolved.workspace_id, "ws-override");
        assert_eq!(resolved.session_root, new_root);
        assert!(new_root.is_dir(), "session_root 目录应在派生依赖时创建");
        assert_eq!(resolved.extra_allowed_dirs.len(), 2);
        assert!(resolved.review_context.auto_approve);
    }

    #[test]
    fn resolve_call_deps_uses_thread_id_when_extensions_workspace_missing() {
        let dir = TempDirGuard::new("mcp-deps-thread");
        let server = make_server(&dir);
        let meta = json!({ "tnbs": { "thread_id": "  thread-only  " } });
        let resolved = server.resolve_call_deps(Some(meta));
        assert_eq!(resolved.workspace_id, "thread-only");
        assert_eq!(resolved.session_root, dir.path().join("template-session"));
        assert!(!resolved.review_context.auto_approve);

        let unchanged = server.resolve_call_deps(None);
        assert_eq!(unchanged.workspace_id, "template-ws");
        assert!(!unchanged.review_context.auto_approve);
    }
}
