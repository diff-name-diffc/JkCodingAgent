//! 单次调用的不可变身份；task-local 只用于 rig 回调边界。

use super::resources::{Claim, ResourceArbiter, ResourceLease};
use crate::agent::state::ActiveRunHandle;
use rig::tool::ToolExecutionError;
use serde_json::Value;
use std::{future::Future, sync::Arc, time::Duration};
use tokio::sync::{watch, OwnedSemaphorePermit};

/// 真实执行存续期间必须保留的守卫；策略层移交 future 时随 invocation 一起移动。
pub(crate) struct ExecutionGuard {
    _resource: Option<ResourceLease>,
    _permit: Option<OwnedSemaphorePermit>,
    _run_lease: Option<ActiveRunHandle>,
}

impl ExecutionGuard {
    pub(crate) fn new(
        resource: Option<ResourceLease>,
        permit: Option<OwnedSemaphorePermit>,
        run_lease: Option<ActiveRunHandle>,
    ) -> Self {
        Self {
            _resource: resource,
            _permit: permit,
            _run_lease: run_lease,
        }
    }
}

impl std::fmt::Debug for ExecutionGuard {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ExecutionGuard").finish_non_exhaustive()
    }
}

/// 自管审查工具的执行声明：审查期间不持锁，副作用边界才取得守卫。
pub(crate) struct DeferredExecution {
    claims: Vec<Claim>,
    run_lease: Option<ActiveRunHandle>,
}

impl DeferredExecution {
    pub(crate) fn new(claims: Vec<Claim>, run_lease: Option<ActiveRunHandle>) -> Self {
        Self { claims, run_lease }
    }
}

impl std::fmt::Debug for DeferredExecution {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DeferredExecution").finish_non_exhaustive()
    }
}

#[derive(Clone, Debug)]
pub(crate) struct ToolInvocationContext {
    pub workspace_id: String,
    pub agent_run_id: String,
    pub task_id: String,
    pub tool_call_id: String,
    pub root_request_message_id: String,
    pub cancel_rx: watch::Receiver<bool>,
    /// enqueue 准入产出的 effective 参数（schema 默认注入 + Draft 2020-12 已校验）。
    /// 调度器路径在 enqueue 计算一次后随本结构流入 worker，`before_call`/`execute`
    /// 直接消费、不再重算；裸路径（顺序批/无上下文）为 None，由策略层自行计算。
    pub prepared_arguments: Option<Value>,
    /// 仅在实际执行前安装；审查和排队阶段不提前持有执行守卫。
    pub execution_guard: Option<Arc<ExecutionGuard>>,
    /// 自管审查工具延迟到副作用边界取得资源与执行额度。
    pub deferred_execution: Option<Arc<DeferredExecution>>,
}

tokio::task_local! {
    static INVOCATION: ToolInvocationContext;
}

impl ToolInvocationContext {
    /// 回调入口取 owned clone；新 spawn 的任务必须显式传递此值。
    pub(crate) fn current() -> Option<Self> {
        INVOCATION.try_with(Clone::clone).ok()
    }

    pub(crate) async fn scope<F: Future>(self, future: F) -> F::Output {
        INVOCATION.scope(self, future).await
    }
}

/// 在自管审查后的真实副作用边界执行操作；非调度/已持守卫路径保持原语义。
pub(crate) async fn with_execution_guard<F, T>(operation: F) -> Result<T, ToolExecutionError>
where
    F: Future<Output = T>,
{
    let Some(mut context) = ToolInvocationContext::current() else {
        return Ok(operation.await);
    };
    let Some(deferred) = context.deferred_execution.clone() else {
        return Ok(operation.await);
    };
    let deadline = tokio::time::Instant::now() + Duration::from_secs(60);
    let resource = ResourceArbiter::shared()
        .acquire(deferred.claims.clone(), context.cancel_rx.clone(), deadline)
        .await
        .map_err(|error| match error {
            super::resources::AcquireError::Cancelled => {
                ToolExecutionError::cancelled("错误：工具尚未执行，本轮运行已取消")
            }
            super::resources::AcquireError::QueueTimeout { .. } => {
                ToolExecutionError::timeout(error.timeout_message())
            }
        })?;
    let permit = tokio::select! {
        permit = super::budgets::leaf_execution_limit().acquire_owned() => permit
            .map_err(|error| ToolExecutionError::other(error.to_string()))?,
        _ = tokio::time::sleep_until(deadline) => {
            return Err(ToolExecutionError::timeout("错误：工具执行额度排队超时"));
        }
        _ = crate::agent::common::wait_for_optional_cancellation(Some(context.cancel_rx.clone())) => {
            return Err(ToolExecutionError::cancelled("错误：工具排队期间已取消，未执行"));
        }
    };
    context.execution_guard = Some(Arc::new(ExecutionGuard::new(
        Some(resource),
        Some(permit),
        deferred.run_lease.clone(),
    )));
    context.deferred_execution = None;
    Ok(context.scope(operation).await)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[tokio::test]
    async fn concurrent_invocations_keep_identity_across_awaits() {
        let (_cancel, cancel_rx) = watch::channel(false);
        let barrier = Arc::new(tokio::sync::Barrier::new(2));
        let mut jobs = tokio::task::JoinSet::new();
        for id in ["first", "second"] {
            let context = ToolInvocationContext {
                workspace_id: "workspace".into(),
                agent_run_id: "run".into(),
                task_id: id.into(),
                tool_call_id: id.into(),
                root_request_message_id: "request".into(),
                cancel_rx: cancel_rx.clone(),
                prepared_arguments: None,
                execution_guard: None,
                deferred_execution: None,
            };
            let barrier = barrier.clone();
            jobs.spawn(context.scope(async move {
                let captured = ToolInvocationContext::current().unwrap();
                barrier.wait().await;
                assert_eq!(captured.tool_call_id, id);
                assert_eq!(ToolInvocationContext::current().unwrap().tool_call_id, id);
                // Tokio spawn 不继承 task-local，避免误关联父调用。
                assert!(tokio::spawn(async { ToolInvocationContext::current() })
                    .await
                    .unwrap()
                    .is_none());
            }));
        }
        while let Some(result) = jobs.join_next().await {
            result.unwrap();
        }
        assert!(ToolInvocationContext::current().is_none());
    }

    #[tokio::test]
    async fn deferred_guard_covers_only_the_side_effect() {
        use super::super::resources::{Claim, Resource, ResourceArbiter};

        let claims = || {
            vec![Claim {
                resource: Resource::Session("deferred-guard-test".into()),
                write: true,
            }]
        };
        let (_cancel_tx, cancel_rx) = watch::channel(false);
        let context = ToolInvocationContext {
            workspace_id: "workspace".into(),
            agent_run_id: "run".into(),
            task_id: "task".into(),
            tool_call_id: "call".into(),
            root_request_message_id: "request".into(),
            cancel_rx: cancel_rx.clone(),
            prepared_arguments: None,
            execution_guard: None,
            deferred_execution: Some(Arc::new(DeferredExecution::new(claims(), None))),
        };
        context
            .scope(async {
                let review_phase = ResourceArbiter::shared()
                    .acquire(
                        claims(),
                        cancel_rx.clone(),
                        tokio::time::Instant::now() + Duration::from_secs(1),
                    )
                    .await
                    .expect("审查阶段不得提前占用资源");
                drop(review_phase);

                with_execution_guard(async {
                    let current = ToolInvocationContext::current().expect("执行上下文");
                    assert!(current.execution_guard.is_some());
                    assert!(current.deferred_execution.is_none());
                    let arbiter = ResourceArbiter::shared();
                    let blocked = arbiter.acquire(
                        claims(),
                        cancel_rx.clone(),
                        tokio::time::Instant::now() + Duration::from_secs(1),
                    );
                    tokio::pin!(blocked);
                    assert!(
                        futures::poll!(&mut blocked).is_pending(),
                        "副作用期间冲突申请必须等待"
                    );
                })
                .await
                .expect("取得延迟执行守卫");

                let after = ResourceArbiter::shared()
                    .acquire(
                        claims(),
                        cancel_rx,
                        tokio::time::Instant::now() + Duration::from_secs(1),
                    )
                    .await
                    .expect("副作用结束后必须释放资源");
                drop(after);
            })
            .await;
    }
}
