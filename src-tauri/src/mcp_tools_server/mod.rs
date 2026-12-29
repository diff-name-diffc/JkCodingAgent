//! 业务工具 MCP Server 抽象层（基于 `rmcp` `ServerHandler` + 进程内 Streamable HTTP 宿主）。
//!
//! 所有业务工具均通过 `ToolDispatcher` 统一调度。
//! 当经 `tnbs-agent` 内核调用时，从 `context.meta`（`params._meta.tnbs`）动态提取当前线程的
//! `workspace_id`、`session_root` 与 `extra_allowed_dirs`。

pub mod http_host;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use parking_lot::Mutex;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, ListToolsResult,
    PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
};
use rmcp::service::RequestContext;
use rmcp::{ErrorData as McpError, RoleServer, ServerHandler};
use serde_json::Value;

use crate::agent::chat_workspace::{ensure_workspace, ChatWorkspace};
use crate::agent::tools_core::{BusinessToolDeps, ToolDispatcher, ToolSurfacePolicy};
use crate::kernel::turn_config::turn_tools_and_prompt;

pub use http_host::BusinessMcpHttpHost;

// HTTP 令牌鉴别调用方，回合 ID 仅约束工具请求的线程和有效期。
// extensions 对外部 MCP 可见，只传随机标识。
const TURN_KEY: &str = "jk_turn_id";
const CONTEXT_RESOLVE_TIMEOUT_SECS: u64 = 20;

fn tool_error_response(message: &str) -> CallToolResponse {
    CallToolResponse::from(CallToolResult::error(vec![ContentBlock::text(message)]))
}

struct AbortTaskOnDrop(tokio::task::JoinHandle<()>);

impl Drop for AbortTaskOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

#[derive(Clone, Default)]
pub(crate) struct ActiveTurns(Arc<Mutex<HashMap<String, String>>>);

pub(crate) struct TurnLease {
    turns: ActiveTurns,
    id: String,
}

impl ActiveTurns {
    pub(crate) fn bind(&self, thread_id: &str, meta: &mut HashMap<String, String>) -> TurnLease {
        let id = uuid::Uuid::new_v4().to_string();
        self.0.lock().insert(id.clone(), thread_id.to_owned());
        meta.insert(TURN_KEY.into(), id.clone());
        TurnLease {
            turns: self.clone(),
            id,
        }
    }

    fn check(&self, thread_id: &str, extensions: &Value) -> Result<(), String> {
        let id = extensions[TURN_KEY]
            .as_str()
            .ok_or("缺少业务工具回合上下文")?;
        if self.0.lock().get(id).map(String::as_str) != Some(thread_id) {
            return Err("业务工具回合已结束或线程不匹配".into());
        }
        Ok(())
    }
}

impl Drop for TurnLease {
    fn drop(&mut self) {
        self.turns.0.lock().remove(&self.id);
    }
}

#[derive(Clone)]
pub struct BusinessToolsMcpServer {
    app_root: PathBuf,
    token: String,
    turns: ActiveTurns,
    deps: Arc<BusinessToolDeps>,
    dispatcher: Arc<ToolDispatcher>,
    tools: Arc<[Tool]>,
}

impl BusinessToolsMcpServer {
    /// 全量业务目录，工具执行前再按线程配置校验授权。
    pub fn new(deps: Arc<BusinessToolDeps>, app_root: PathBuf) -> Self {
        Self::with_dispatcher(deps, app_root, ToolDispatcher::shared().clone())
    }

    pub(crate) fn with_dispatcher(
        deps: Arc<BusinessToolDeps>,
        app_root: PathBuf,
        dispatcher: Arc<ToolDispatcher>,
    ) -> Self {
        // schema 在注册时已校验。MCP 列表请求只克隆 rmcp 的共享引用。
        let tools = dispatcher
            .visible_specs()
            .map(|spec| {
                let schema = spec
                    .input_schema
                    .as_object()
                    .expect("注册时已校验 schema")
                    .clone();
                Tool::new(spec.name, spec.description, Arc::new(schema))
            })
            .collect();
        Self {
            deps,
            app_root,
            token: format!("Bearer {}", uuid::Uuid::new_v4()),
            turns: ActiveTurns::default(),
            dispatcher,
            tools,
        }
    }

    pub fn tools_list(&self) -> Vec<Tool> {
        self.tools.to_vec()
    }

    // 本机环回端口不是身份凭据。令牌只交给内置服务的 HTTP transport，
    // 不放在所有外部服务器都能读取的 mcp_meta 中。
    fn authenticate(&self, context: &RequestContext<RoleServer>) -> Result<(), McpError> {
        let header = context
            .extensions
            .get::<http::request::Parts>()
            .and_then(|parts| parts.headers.get(http::header::AUTHORIZATION));
        if header.is_some_and(|h| h.as_bytes() == self.token.as_bytes()) {
            Ok(())
        } else {
            Err(McpError::invalid_request("未授权的业务工具请求", None))
        }
    }

    fn resolve_call_deps(&self, tnbs: &Value, name: &str) -> Result<Arc<BusinessToolDeps>, String> {
        let mut deps = (*self.deps).clone();
        let thread_id = tnbs["thread_id"]
            .as_str()
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .ok_or("业务工具调用缺少线程 ID")?;
        let ext = &tnbs["extensions"];
        if ext["workspace_id"].as_str() != Some(thread_id) {
            return Err("业务工具工作区与线程不匹配".into());
        }
        self.turns.check(thread_id, ext)?;
        let binding = deps
            .db
            .get_kernel_thread_binding(thread_id)
            .map_err(|e| format!("读取工具会话失败：{e:#}"))?
            .ok_or("业务工具会话不存在或已被删除")?;
        let settings = deps
            .db
            .get_settings_v2()
            .map_err(|e| format!("读取工具设置失败：{e:#}"))?;
        let (names, _) =
            turn_tools_and_prompt(&deps.db, &settings, &binding.kind, &binding.category_id)?;
        let _spec = self.dispatcher.spec(name).ok_or("未注册的业务工具")?;
        if !ToolSurfacePolicy::for_selection(&binding.kind, &names)
            .is_some_and(|policy| policy.allows(name))
        {
            return Err(format!("当前会话未启用工具 {name}"));
        }

        // 授权目录只从宿主绑定派生，扩展字段不能扩大访问范围。
        let cwd = PathBuf::from(binding.cwd);
        let claimed: Vec<PathBuf> = serde_json::from_str(
            ext["extra_allowed_dirs"]
                .as_str()
                .ok_or("缺少会话授权目录")?,
        )
        .map_err(|e| format!("会话授权目录无效：{e}"))?;
        if !cwd.is_absolute()
            || claimed != [cwd.clone()]
            || !cwd.is_dir()
            || cwd
                .canonicalize()
                .map_err(|e| format!("无法解析会话目录：{e}"))?
                != cwd
        {
            return Err("会话授权目录与本地绑定不匹配".into());
        }
        let session_root = ensure_workspace(
            &self.app_root,
            &ChatWorkspace::session_directory(&self.app_root, thread_id),
        )?;
        if ext["session_root"].as_str().map(std::path::Path::new) != Some(session_root.as_path()) {
            return Err("会话临时目录与本地绑定不匹配".into());
        }
        deps.workspace_id = thread_id.to_owned();
        deps.session_root = session_root;
        deps.extra_allowed_dirs = vec![cwd];
        deps.tool_timeouts = settings.tool_timeouts;
        deps.image_model = settings.shared.image_model(name).cloned();
        Ok(Arc::new(deps))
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
        context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        self.authenticate(&context)?;
        Ok(ListToolsResult::with_all_items(self.tools_list()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        self.authenticate(&context)?;
        let args = Value::Object(request.arguments.unwrap_or_default());
        let tnbs = context
            .meta
            .get("tnbs")
            .cloned()
            .ok_or_else(|| McpError::invalid_params("缺少内核调用上下文", None))?;
        let name = request.name.to_string();

        // 桥接内核 rmcp 取消通知（context.ct）到工具内部使用的 watch 取消通道。
        // bridge 任务由 guard 保证在 call_tool 退出时回收；上游掉线不会误触发取消。
        let (mcp_cancel_tx, mcp_cancel_rx) = tokio::sync::watch::channel(false);
        let ct = context.ct.clone();
        let bridge = tokio::spawn(async move {
            ct.cancelled().await;
            mcp_cancel_tx.send_replace(true);
        });
        let _bridge_guard = AbortTaskOnDrop(bridge);

        // 上下文解析含 SQLite 读取，放入 spawn_blocking 并加独立超时与取消，
        // 避免连接池 / 数据库异常时连调度器都没进入就永久挂起。
        let server = self.clone();
        let lookup = tokio::task::spawn_blocking(move || server.resolve_call_deps(&tnbs, &name));
        let lookup_budget = std::time::Duration::from_secs(CONTEXT_RESOLVE_TIMEOUT_SECS);
        let call_deps = tokio::select! {
            biased;
            _ = context.ct.cancelled() => {
                return Ok(tool_error_response("业务工具调用已被取消，未执行"));
            }
            res = tokio::time::timeout(lookup_budget, lookup) => match res {
                Ok(joined) => joined
                    .map_err(|e| McpError::internal_error(format!("加载业务工具上下文失败：{e}"), None))?
                    .map_err(|e| McpError::invalid_params(e, None))?,
                Err(_) => {
                    return Ok(tool_error_response(&format!(
                        "加载业务工具上下文超时（{CONTEXT_RESOLVE_TIMEOUT_SECS}s），已放弃本次调用"
                    )));
                }
            },
        };
        let result = match self
            .dispatcher
            .dispatch_with_cancel(call_deps, request.name.as_ref(), args, Some(mcp_cancel_rx))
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

#[cfg(test)]
pub(crate) mod deps_tests;
