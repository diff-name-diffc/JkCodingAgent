//! 统一业务工具注册表与运行调度引擎（`ToolDispatcher`）。
//!
//! 职责：
//! - 维护按 `ToolGroup` 归类的唯一工具注册表
//! - 与 `ToolSurfacePolicy` 配合输出按需 `list_tools`
//! - 所有工具调用必经 `ToolHook` 管线（`before_call` → handler → `on_error` / `after_call`）

mod arguments;

use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use serde_json::Value;

use super::hooks::{
    AllowlistHook, AuditLogHook, HookDecision, PathSandboxHook, ToolCallContext, ToolHook,
};
use super::surface::ToolSurfacePolicy;
use super::{BusinessToolDeps, BusinessToolSpec, ToolOutput};
use crate::agent::tool_error::ToolError;

pub type ToolHandlerFuture =
    Pin<Box<dyn Future<Output = Result<ToolOutput, ToolError>> + Send + 'static>>;
pub type ToolHandlerFn = Arc<dyn Fn(ToolCallContext) -> ToolHandlerFuture + Send + Sync>;

/// 注册在统一调度器中的单个业务工具条目。
pub struct RegisteredTool {
    pub spec: BusinessToolSpec,
    pub handler: ToolHandlerFn,
}

/// 统一工具运行调度器。
pub struct ToolDispatcher {
    tools: BTreeMap<String, RegisteredTool>,
    hooks: Vec<Arc<dyn ToolHook>>,
    surface: ToolSurfacePolicy,
}

impl ToolDispatcher {
    pub fn new(surface: ToolSurfacePolicy) -> Self {
        Self {
            tools: BTreeMap::new(),
            hooks: Vec::new(),
            surface,
        }
    }

    /// 构造包含全部业务分组 + 标准 Hook 链（Allowlist / PathSandbox / AuditLog）的默认调度器。
    pub fn with_default_groups(surface: ToolSurfacePolicy) -> Self {
        let mut dispatcher = Self::new(surface.clone());
        dispatcher.register_hook(Arc::new(AllowlistHook::new(surface)));
        dispatcher.register_hook(Arc::new(PathSandboxHook));
        dispatcher.register_hook(Arc::new(AuditLogHook));
        super::groups::register_all_groups(&mut dispatcher);
        dispatcher
    }

    pub fn register_tool(
        &mut self,
        spec: BusinessToolSpec,
        handler: impl Fn(ToolCallContext) -> ToolHandlerFuture + Send + Sync + 'static,
    ) {
        assert!(
            !self.tools.contains_key(spec.name),
            "重复注册业务工具：{}",
            spec.name
        );
        self.tools.insert(
            spec.name.to_string(),
            RegisteredTool {
                spec,
                handler: Arc::new(handler),
            },
        );
    }

    pub fn register_hook(&mut self, hook: Arc<dyn ToolHook>) {
        self.hooks.push(hook);
    }

    /// 全量已注册工具（不受当前 `surface` 过滤影响）。
    pub fn all_specs(&self) -> Vec<BusinessToolSpec> {
        self.tools
            .values()
            .map(|entry| entry.spec.clone())
            .collect()
    }

    /// 按当前回合 `ToolSurfacePolicy` 过滤后的可见工具列表（供 MCP `list_tools`）。
    pub fn visible_specs(&self) -> Vec<BusinessToolSpec> {
        self.tools
            .values()
            .filter(|entry| self.surface.allows(entry.spec.group, entry.spec.name))
            .map(|entry| entry.spec.clone())
            .collect()
    }

    /// 统一调度执行入口：必经 Hook 管线。
    pub async fn dispatch(
        &self,
        deps: Arc<BusinessToolDeps>,
        tool_name: &str,
        args: Value,
    ) -> Result<ToolOutput, ToolError> {
        let Some(entry) = self.tools.get(tool_name) else {
            return Err(ToolError::new(format!("错误：未知业务工具：{tool_name}"))
                .with_code("unknown_tool"));
        };

        let mut ctx = ToolCallContext::new(tool_name.to_string(), entry.spec.group, deps, args);

        if let Err(error) = arguments::check(&entry.spec.input_schema, &ctx.args) {
            return self.finish(&ctx, Err(error)).await;
        }
        for hook in &self.hooks {
            if let HookDecision::Deny(error) = hook.before_call(&mut ctx).await {
                return self.finish(&ctx, Err(error)).await;
            }
        }
        let result = (entry.handler)(ctx.clone()).await;
        self.finish(&ctx, result).await
    }

    async fn finish(
        &self,
        ctx: &ToolCallContext,
        mut result: Result<ToolOutput, ToolError>,
    ) -> Result<ToolOutput, ToolError> {
        if let Err(ref error) = result {
            for hook in &self.hooks {
                hook.on_error(ctx, error).await;
            }
        }
        for hook in self.hooks.iter().rev() {
            hook.after_call(ctx, &mut result).await;
        }
        result
    }
}
