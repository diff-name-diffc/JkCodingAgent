//! 业务工具共享注册表。所有调用统一验证授权和参数，审计不输出凭据、入参及工具结果。

mod arguments;

use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, LazyLock};

use crate::shared::cancel::{wait_for_explicit_cancel, CancelSignal};
use crate::shared::path::{resolve_path, string_arg};
use serde_json::Value;
use std::time::{Duration, Instant};
use tokio::sync::watch;

use super::surface::ToolSurfacePolicy;
use super::trace::{self, ToolTraceRecord};
use super::{budget, BusinessToolDeps, BusinessToolSpec, ToolOutput};
use crate::agent::tool_error::ToolError;

type ToolHandlerFuture =
    Pin<Box<dyn Future<Output = Result<ToolOutput, ToolError>> + Send + 'static>>;
type ToolHandlerFn = Box<dyn Fn(ToolCallContext) -> ToolHandlerFuture + Send + Sync>;

/// 注册在统一调度器中的单个业务工具条目。
struct RegisteredTool {
    spec: BusinessToolSpec,
    handler: ToolHandlerFn,
}

pub struct ToolCallContext {
    pub tool_name: &'static str,
    pub deps: Arc<BusinessToolDeps>,
    pub args: Value,
    /// 来自 MCP 客户端取消通知或宿主超时兜底的显式取消信号。
    pub cancel_rx: Option<watch::Receiver<bool>>,
}

pub struct ToolDispatcher {
    tools: BTreeMap<&'static str, RegisteredTool>,
    surface: ToolSurfacePolicy,
}

impl ToolDispatcher {
    /// 默认注册表不持有工作区或凭据，供设置目录、回合过滤和 MCP 服务共同借用。
    pub fn shared() -> &'static Arc<Self> {
        static DISPATCHER: LazyLock<Arc<ToolDispatcher>> = LazyLock::new(|| {
            Arc::new(ToolDispatcher::with_default_groups(ToolSurfacePolicy::all()))
        });
        &DISPATCHER
    }

    pub fn spec(&self, name: &str) -> Option<&BusinessToolSpec> {
        self.tools.get(name).map(|tool| &tool.spec)
    }

    pub fn with_default_groups(surface: ToolSurfacePolicy) -> Self {
        let mut dispatcher = Self::empty(surface);
        super::groups::register_all_groups(&mut dispatcher);
        dispatcher
    }

    pub fn empty(surface: ToolSurfacePolicy) -> Self {
        Self {
            tools: BTreeMap::new(),
            surface,
        }
    }

    pub fn register_tool<Fut>(
        &mut self,
        spec: BusinessToolSpec,
        handler: impl Fn(ToolCallContext) -> Fut + Send + Sync + 'static,
    ) where
        Fut: Future<Output = Result<ToolOutput, ToolError>> + Send + 'static,
    {
        assert!(
            spec.input_schema.is_object(),
            "工具 {} 的参数描述必须是对象",
            spec.name
        );
        let name = spec.name;
        let tool = RegisteredTool {
            spec,
            handler: Box::new(move |ctx| Box::pin(handler(ctx))),
        };
        assert!(
            self.tools.insert(name, tool).is_none(),
            "重复注册业务工具：{name}"
        );
    }

    pub fn visible_specs(&self) -> impl Iterator<Item = &BusinessToolSpec> {
        self.tools
            .values()
            .map(|tool| &tool.spec)
            .filter(|spec| self.surface.allows(spec.name))
    }

    #[cfg(test)]
    pub async fn dispatch(
        &self,
        deps: Arc<BusinessToolDeps>,
        tool_name: &str,
        args: Value,
    ) -> Result<ToolOutput, ToolError> {
        self.dispatch_with_cancel(deps, tool_name, args, None).await
    }

    pub async fn dispatch_with_cancel(
        &self,
        deps: Arc<BusinessToolDeps>,
        tool_name: &str,
        args: Value,
        cancel_rx: Option<watch::Receiver<bool>>,
    ) -> Result<ToolOutput, ToolError> {
        let Some(entry) = self.tools.get(tool_name) else {
            return Err(ToolError::new(format!("错误：未知业务工具：{tool_name}"))
                .with_code("unknown_tool"));
        };

        let start = Instant::now();
        let spec = &entry.spec;
        let budget = budget::for_tool_call(spec.name, &args);
        let budget_ms = budget.as_millis() as u64;
        let trace_id = uuid::Uuid::new_v4().to_string();
        trace::emit(ToolTraceRecord {
            event: "start",
            trace_id: trace_id.clone(),
            group: spec.group.as_str().to_string(),
            tool: spec.name.to_string(),
            status: "running".to_string(),
            code: None,
            elapsed_ms: 0,
            budget_ms,
        });

        let signal = CancelSignal::new(cancel_rx);
        let mut fut = Box::pin(async {
            if !self.surface.allows(spec.name) {
                return Err(ToolError::new(format!("当前回合未启用工具 {}", spec.name))
                    .with_code("tool_disabled"));
            }
            arguments::check(&spec.input_schema, &args)?;
            let mut ctx = ToolCallContext {
                tool_name: spec.name,
                deps,
                args,
                cancel_rx: Some(signal.receiver()),
            };
            normalize_paths(&mut ctx).await?;
            (entry.handler)(ctx).await
        });

        enum Stop {
            Completed(Result<ToolOutput, ToolError>),
            BudgetTimeout,
            Cancelled,
        }
        let stop = tokio::select! {
            biased;
            result = tokio::time::timeout(budget, &mut fut) => match result {
                Ok(result) => Stop::Completed(result),
                Err(_) => Stop::BudgetTimeout,
            },
            _ = wait_for_explicit_cancel(Some(signal.receiver())) => Stop::Cancelled,
        };

        let grace = Duration::from_secs(budget::DISPATCH_CANCEL_GRACE_SECS);
        let (result, event) = match stop {
            Stop::Completed(result) => (result, "end"),
            Stop::BudgetTimeout => {
                signal.cancel();
                let timeout_error = |cleaned: bool| {
                    let suffix = if cleaned {
                        "已取消并完成通道清理"
                    } else {
                        "取消清理超时，已强制放弃调用"
                    };
                    ToolError::new(format!(
                        "错误：工具 {} 超过宿主执行预算（{}s），{suffix}；远端或外部副作用状态可能未知，重跑前先核实",
                        spec.name,
                        budget.as_secs()
                    ))
                    .with_code("timeout")
                };
                let (result, event) = match tokio::time::timeout(grace, &mut fut).await {
                    Ok(Ok(_)) => (Err(timeout_error(true)), "timeout"),
                    Ok(Err(error)) => {
                        let code = error.code.clone();
                        let is_timeout = code.as_deref() == Some("timeout");
                        (
                            Err(error),
                            if is_timeout {
                                "timeout"
                            } else {
                                event_name(&code)
                            },
                        )
                    }
                    Err(_) => (Err(timeout_error(false)), "timeout"),
                };
                (result, event)
            }
            Stop::Cancelled => {
                signal.cancel();
                match tokio::time::timeout(grace, &mut fut).await {
                    Ok(result) => (result, "cancelled"),
                    Err(_) => (
                        Err(ToolError::cancelled(format!(
                            "错误：工具 {} 调用已取消，清理超时已强制放弃",
                            spec.name
                        ))),
                        "cancelled",
                    ),
                }
            }
        };

        let status = match &result {
            Ok(_) => "ok",
            Err(error) => error.code.as_deref().unwrap_or("tool_error"),
        };
        let code = match &result {
            Ok(_) => None,
            Err(error) => Some(error.code.clone().unwrap_or_else(|| "tool_error".into())),
        };
        let elapsed_ms = start.elapsed().as_millis() as u64;
        eprintln!(
            "[tool-dispatch] group={} tool={} status={status} elapsed_ms={elapsed_ms} budget_ms={budget_ms} trace={}",
            spec.group.as_str(),
            spec.name,
            &trace_id[..8]
        );
        trace::emit(ToolTraceRecord {
            event,
            trace_id,
            group: spec.group.as_str().to_string(),
            tool: spec.name.to_string(),
            status: status.to_string(),
            code,
            elapsed_ms,
            budget_ms,
        });
        result
    }
}

fn event_name(code: &Option<String>) -> &'static str {
    match code.as_deref() {
        Some("cancelled") => "cancelled",
        Some("timeout") => "timeout",
        _ => "end",
    }
}

/// 在调用处理器之前将本地路径替换为已经授权的绝对路径。远程 SSH 参数不走本地解析。
async fn normalize_paths(ctx: &mut ToolCallContext) -> Result<(), ToolError> {
    let key = match ctx.tool_name {
        "sync_directory" => "source",
        "edit_image" => "image_path",
        "browser_open_url" => "url",
        _ => return Ok(()),
    };
    let raw = string_arg(&ctx.args, key)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| ToolError::new(format!("{key} 不能为空")).with_code("invalid_args"))?;
    let deps = ctx.deps.clone();
    let resolved = if key == "url" {
        super::groups::browser::resolve_target_url(
            raw,
            deps.session_root.clone(),
            deps.extra_allowed_dirs.clone(),
        )
        .await?
    } else {
        tokio::task::spawn_blocking(move || -> Result<String, String> {
            let path = if let Some(id) = raw
                .strip_prefix("chat-image://")
                .filter(|_| key == "image_path")
            {
                crate::chat_images::resolve_image(&deps.db, Some(&deps.workspace_id), id)
                    .map_err(|e| format!("{e:#}"))?
            } else {
                let path = if raw
                    .get(..5)
                    .is_some_and(|s| s.eq_ignore_ascii_case("file:"))
                {
                    super::file_url::file_url_to_path(&raw)?
                        .into_os_string()
                        .into_string()
                        .map_err(|_| "路径包含非 UTF-8 字符")?
                } else {
                    raw
                };
                resolve_path(&deps.session_root, &deps.extra_allowed_dirs, &path)?
            };
            path.into_os_string()
                .into_string()
                .map_err(|_| "路径包含非 UTF-8 字符".into())
        })
        .await
        .map_err(|e| ToolError::new(format!("校验路径失败：{e}")))?
        .map_err(|e| ToolError::new(e).with_code("path_sandbox_denied"))?
    };
    ctx.args[key] = Value::String(resolved);
    Ok(())
}
