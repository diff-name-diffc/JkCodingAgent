//! 业务工具 MCP Server 抽象层（基于 `rmcp` `ServerHandler` + 进程内 Streamable HTTP 宿主）。
//!
//! 所有业务工具均通过 `ToolDispatcher` + `ToolHook` 管线统一调度。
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

use crate::agent::chat_workspace::ChatWorkspace;
use crate::agent::tool_policy::ToolTimeoutDefaults;
use crate::agent::tools_core::{BusinessToolDeps, ToolDispatcher, ToolSurfacePolicy};
use crate::kernel::turn_config::{ensure_workspace, turn_tools_and_prompt};

pub use http_host::BusinessMcpHttpHost;

// HTTP 令牌鉴别调用方，回合 ID 仅约束工具请求的线程和有效期。
// extensions 对外部 MCP 可见，只传随机标识。
const TURN_KEY: &str = "jk_turn_id";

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
}

impl BusinessToolsMcpServer {
    /// 全量业务工具面（所有分组 + 标准 Hook 链）。
    pub fn new(deps: Arc<BusinessToolDeps>, app_root: PathBuf) -> Self {
        Self::for_surface(deps, app_root, ToolSurfacePolicy::all())
    }

    /// 按需工具面（针对单次 `SubmitTurn` 的分组 / 工具白名单与禁用表）。
    pub fn for_surface(
        deps: Arc<BusinessToolDeps>,
        app_root: PathBuf,
        surface: ToolSurfacePolicy,
    ) -> Self {
        Self {
            deps,
            app_root,
            token: format!("Bearer {}", uuid::Uuid::new_v4()),
            turns: ActiveTurns::default(),
            dispatcher: Arc::new(ToolDispatcher::with_default_groups(surface)),
        }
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
        let spec = crate::agent::tools_core::business_tool_catalog()
            .iter()
            .find(|spec| spec.name == name)
            .ok_or("未注册的业务工具")?;
        if !ToolSurfacePolicy::for_selection(&binding.kind, &names)
            .is_some_and(|policy| policy.allows(spec.group, name))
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
        deps.tool_timeouts = ToolTimeoutDefaults::from(&settings.tool_timeouts);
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
        let server = self.clone();
        let call_deps = tokio::task::spawn_blocking(move || server.resolve_call_deps(&tnbs, &name))
            .await
            .map_err(|e| McpError::internal_error(format!("加载业务工具上下文失败：{e}"), None))?
            .map_err(|e| McpError::invalid_params(e, None))?;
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

#[cfg(test)]
pub(crate) mod deps_tests;
