//! 受管工具任务：worker 同步执行并结算，协调器负责唯一应答与结果交付。
//! 纯同步模型：没有后台移交、没有跨 Run 完成通知；异常收尾强制收口并补齐终态。
use super::{
    batch::classify_tool_error,
    invocation::ToolInvocationContext,
    resources::{Claim, Resource, ResourceArbiter},
    support::{tool_error_text, tool_output_text},
    surface::ToolExecutionPolicy,
};
use crate::agent::rig_ext::{
    tool_result::{prepare::ResultPreparer, RigToolResultPolicy},
    tools::{run_record::prepare_arguments, spec::ToolSpec},
};
use crate::agent::{
    db::{
        tool_completions::{CompletionDraft, ToolCompletion},
        DispatcherDb, NewToolRun, ToolArtifactDraft, ToolRunTraceContext,
    },
    state::ActiveRunHandle,
};
use anyhow::{Context, Result};
use futures::FutureExt;
use rig::{
    message::ToolCall,
    tool::{PortableDynamicTool, ToolExecutionError},
};
mod claims;
mod dispatch;
use claims::claims;

use std::{collections::BTreeMap, sync::Arc, time::Duration};
use tokio::{sync::watch, task::JoinSet, time::Instant};

/// 任务级控制块：派发轮次、任务取消通道、是否已进入实际执行。
pub(crate) struct TaskControl {
    pub round: u64,
    pub cancel_tx: watch::Sender<bool>,
    pub active: Arc<std::sync::atomic::AtomicBool>,
}

/// 取消/超时信号发出后，在途 worker 收敛的兜底上限（app_policy 的统一超时
/// 收口与此处共用同一上限，单一出处防止两层数值漂移）。
///
/// 工具全部同步有界：正常路径由工具自身的统一超时（`tools/spec.rs` 策略表）
/// 与取消通道即时收口，远早于此即已收敛。选 600 秒是「最大合法预算」量级的
/// 最后防线；到达上限即强制收口（drop/abort 释放执行守卫）并补齐终态，
/// 不存在后台移交与跨 Run 通知。
pub(super) const SETTLE_CEILING: Duration = Duration::from_secs(600);

/// 强制收口前给取消信号的短宽限：响应取消的工具在此窗口内真实终止并结算。
const CANCEL_SETTLE_GRACE: Duration = Duration::from_secs(10);

#[derive(Debug, thiserror::Error)]
#[error("Agent 运行已取消")]
pub(super) struct RuntimeCancelled;

pub(crate) struct TaskScheduler {
    runtime: Arc<super::runtime::ScopeRuntime>,
    pub db: DispatcherDb,
    pub workspace: String,
    pub run_id: String,
    pub scope_id: String,
    pub calls: BTreeMap<String, ToolCall>,
    jobs: JoinSet<Result<i64>>,
    pub ready: BTreeMap<i64, ToolCompletion>,
    /// 本 run 内已结算（拿到终态 completion）的任务 id 全集：含失败/取消终态，
    /// 交付与观察确认后仍保留——wait 条件判定的唯一事实来源。
    settled: std::collections::BTreeSet<String>,
    cancel: watch::Receiver<bool>,
    prepare: ResultPreparer,
    budgets: Arc<super::budgets::RunBudgets>,
    delivery_permits: BTreeMap<String, tokio::sync::OwnedSemaphorePermit>,
    controls: BTreeMap<String, TaskControl>,
    run_lease: Option<ActiveRunHandle>,
    events: tauri::ipc::Channel<crate::agent::rig_ext::events::AgentEvent>,
    /// 可选的第二条事件通道：只有当宿主需要把叶子台账的 `ToolRunUpdated`
    /// 推给前端时才注入（ToolProgram 叶子宿主）。与 `events` 分开是刻意的：
    /// 叶子若把 `ToolStarted`/`ToolFinished` 发到真实通道，前端会按
    /// `tool_call_id`（形如 `program-call:step1`）新建顶层工具卡片。
    run_events: Option<tauri::ipc::Channel<crate::agent::rig_ext::events::AgentEvent>>,
}

impl TaskScheduler {
    pub(crate) fn new(
        db: DispatcherDb,
        workspace: String,
        cancel: watch::Receiver<bool>,
        prepare: ResultPreparer,
        events: tauri::ipc::Channel<crate::agent::rig_ext::events::AgentEvent>,
        run_events: Option<tauri::ipc::Channel<crate::agent::rig_ext::events::AgentEvent>>,
    ) -> Self {
        let parent = ToolInvocationContext::current();
        let run_id = parent
            .as_ref()
            .map(|p| p.agent_run_id.clone())
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let budgets = super::budgets::RunBudgets::shared(&run_id);
        let scope_id = uuid::Uuid::new_v4().to_string();
        let runtime =
            super::runtime::ScopeRuntime::new(&run_id, &scope_id, &workspace, events.clone());
        Self {
            db,
            workspace,
            run_id,
            scope_id,
            runtime,
            calls: BTreeMap::new(),
            jobs: JoinSet::new(),
            ready: BTreeMap::new(),
            settled: Default::default(),
            cancel,
            prepare,
            budgets,
            delivery_permits: BTreeMap::new(),
            controls: BTreeMap::new(),
            events,
            run_events,
            run_lease: ActiveRunHandle::current(),
        }
    }

    pub(crate) fn pending(&self) -> bool {
        !self.calls.is_empty()
    }

    pub(crate) fn delivered(&mut self, task: &str) {
        self.delivery_permits.remove(task);
        self.controls.remove(task);
        self.calls.remove(task);
    }

    /// 尚未结算的在途任务数（控制批拒绝文案的 pending_count）。
    pub(crate) fn unsettled_count(&self) -> usize {
        self.calls
            .keys()
            .filter(|id| !self.settled.contains(*id))
            .count()
    }

    /// 按 task_id 取回并移除自身结算（共享调度器下每个宿主只取自己的那条）。
    ///
    /// `ready` 以 `event_id` 为键，不能整体 clear：同一调度器上其它叶子可能还有
    /// 未取走的结算。找不到即返回 None（调用方可据此判断 job 已空但结算未到）。
    pub(crate) fn take_completion(&mut self, task: &str) -> Option<ToolCompletion> {
        let event_id = self
            .ready
            .iter()
            .find(|(_, completion)| completion.tool_run_id == task)
            .map(|(event_id, _)| *event_id)?;
        self.ready.remove(&event_id)
    }

    /// 是否仍有在途 worker：宿主据此区分「还在跑」与「job 已空却缺结算」。
    pub(crate) fn has_jobs(&self) -> bool {
        !self.jobs.is_empty()
    }

    async fn absorb(&mut self, event: i64) -> Result<()> {
        let (db, run, scope) = (self.db.clone(), self.run_id.clone(), self.scope_id.clone());
        let rows =
            tokio::task::spawn_blocking(move || db.pending_tool_completions(&run, &scope, event))
                .await??;
        for row in rows {
            self.settled.insert(row.tool_run_id.clone());
            self.ready.entry(row.event_id).or_insert(row);
        }
        Ok(())
    }

    /// fatal 结算守卫：与 `drive` 同语义——发现致命故障即请求取消并停止循环。
    fn ensure_no_fatal(&self) -> Result<()> {
        if self.ready.values().any(|event| event.fatal) {
            if let Some(lease) = &self.run_lease {
                lease.request_cancel();
            }
            anyhow::bail!("工具发生致命故障，已停止模型请求与新工具调用");
        }
        Ok(())
    }

    pub(crate) async fn drive<F: std::future::Future>(&mut self, future: F) -> Result<F::Output> {
        self.ensure_no_fatal()?;
        self.runtime.phase("deciding");
        tokio::pin!(future);
        let mut cancel = self.cancel.clone();
        loop {
            if *cancel.borrow() {
                return Err(RuntimeCancelled.into());
            }
            tokio::select! {
                result = &mut future => return Ok(result),
                _ = cancel.changed() => { return Err(RuntimeCancelled.into()); },
                job = self.jobs.join_next(), if !self.jobs.is_empty() => {
                    if let Some(job) = job { self.absorb(job.context("工具 worker 退出异常")??).await?; }
                    self.ensure_no_fatal()?;
                }
            }
        }
    }
    pub(crate) async fn collect_ready(&mut self) -> Result<()> {
        while let Some(job) = self.jobs.try_join_next() {
            self.absorb(job.context("工具 worker 退出异常")??).await?;
        }
        Ok(())
    }
    pub(crate) async fn window(&mut self, deadline: Instant) -> Result<()> {
        loop {
            tokio::select! {
                job = self.jobs.join_next(), if !self.jobs.is_empty() => {
                    if let Some(job) = job { self.absorb(job.context("工具 worker 退出异常")??).await?; }
                }
                _ = tokio::time::sleep_until(deadline) => break,
                else => break,
            }
            if self.jobs.is_empty() {
                break;
            }
        }
        Ok(())
    }
    pub(crate) fn cancel_all(&self) {
        for control in self.controls.values() {
            control.cancel_tx.send_replace(true);
        }
    }

    pub(crate) fn cancel_queued(&self, round: Option<u64>) {
        for control in self.controls.values() {
            if round.is_none_or(|r| r == control.round)
                && control
                    .active
                    .compare_exchange(
                        false,
                        true,
                        std::sync::atomic::Ordering::AcqRel,
                        std::sync::atomic::Ordering::Acquire,
                    )
                    .is_ok()
            {
                control.cancel_tx.send_replace(true);
            }
        }
    }
    /// 收敛全部在途 worker。正常路径受工具自身的统一超时/取消通道约束；整次收敛共用
    /// 一条 `SETTLE_CEILING` 上限（不随单个 worker 结算顺延，避免长尾把收尾拖成小时
    /// 级）。到达上限：发取消 → 短宽限收敛 → 仍不收敛则强制 abort 并补齐终态，
    /// 报「结算未确认」——纯同步收口，不存在后台移交。
    pub(crate) async fn drain(&mut self) -> Result<()> {
        self.drain_until(Instant::now() + SETTLE_CEILING).await
    }

    async fn drain_until(&mut self, deadline: Instant) -> Result<()> {
        let mut failure = None;
        loop {
            // 单独一条语句取值：让 `join_next` 的借用在本语句结束时收束，
            // 后续 absorb/收口才能再借 `self`。
            let next = tokio::time::timeout_at(deadline, self.jobs.join_next()).await;
            let job = match next {
                Ok(job) => job,
                Err(_) => {
                    let pending = self.jobs.len();
                    self.cancel_all();
                    self.force_settle(&mut failure).await;
                    let unconfirmed = anyhow::anyhow!(
                        "工具结算未确认：发出取消信号后仍有 {pending} 个工具调用未在 {} 秒内收敛，已强制收口并补齐终态（副作用状态未知，禁止自动重跑）。",
                        SETTLE_CEILING.as_secs()
                    );
                    return Err(match failure {
                        Some(failure) => {
                            unconfirmed.context(format!("此前已有工具 worker 失败：{failure:#}"))
                        }
                        None => unconfirmed,
                    });
                }
            };
            let Some(job) = job else { break };
            match job {
                Ok(Ok(event)) => {
                    if let Err(error) = self.absorb(event).await {
                        failure = Some(error);
                    }
                }
                Ok(Err(error)) => failure = Some(error),
                Err(error) => failure = Some(error.into()),
            }
        }
        if let Some(error) = failure {
            return Err(error);
        }
        Ok(())
    }

    /// 取消信号已发出后的强制收口：短宽限内等待真实结算，到期 abort 剩余
    /// worker（释放执行守卫），并为缺失结算的调用补齐明确终态。
    async fn force_settle(&mut self, failure: &mut Option<anyhow::Error>) {
        let grace = Instant::now() + CANCEL_SETTLE_GRACE;
        while !self.jobs.is_empty() {
            match tokio::time::timeout_at(grace, self.jobs.join_next()).await {
                Ok(Some(job)) => match job {
                    Ok(Ok(event)) => {
                        if let Err(error) = self.absorb(event).await {
                            *failure = Some(error);
                        }
                    }
                    Ok(Err(error)) => *failure = Some(error),
                    Err(error) => *failure = Some(error.into()),
                },
                Ok(None) => break,
                Err(_) => {
                    self.jobs.abort_all();
                    // abort 后已完成的 worker 仍正常返回结算；被中止的返回 JoinError。
                    while let Some(job) = self.jobs.join_next().await {
                        if let Ok(Ok(event)) = job {
                            if let Err(error) = self.absorb(event).await {
                                *failure = Some(error);
                            }
                        }
                    }
                    break;
                }
            }
        }
        let missing: Vec<String> = self
            .calls
            .keys()
            .filter(|id| !self.settled.contains(*id))
            .cloned()
            .collect();
        if let Err(error) = self
            .backfill_missing(
                &missing,
                "failed",
                "external_state_unknown",
                false,
                "错误：工具收尾超时，已强制终止；执行结果未知，禁止自动重跑副作用。",
            )
            .await
        {
            failure.get_or_insert(error);
        }
    }
    pub(crate) async fn shutdown(&mut self) -> Result<()> {
        if self.jobs.is_empty() {
            return Ok(());
        }
        if let Some(lease) = &self.run_lease {
            lease.request_cancel();
        }
        self.cancel_all();
        let runtime = self.runtime.clone();
        runtime.phase("cancelling");
        // 5 秒宽限只负责把 phase 切到 cleaning；总等待与 `drain` 共用同一上限。
        let drain = self.drain_until(Instant::now() + SETTLE_CEILING);
        tokio::pin!(drain);
        tokio::select! {
            result = &mut drain => result,
            _ = tokio::time::sleep(Duration::from_secs(5)) => {
                runtime.phase("cleaning");
                drain.await
            }
        }
    }
}

impl Drop for TaskScheduler {
    fn drop(&mut self) {
        // 异常早退（panic/提前 return）：先发取消再 abort，立即释放执行守卫。
        // 正常路径已由 shutdown/drain 收敛；此处缺失的结算由应用重启时的
        // recover_interrupted_tool_tasks 按中断事实补齐。
        if !self.jobs.is_empty() {
            if let Some(lease) = &self.run_lease {
                lease.request_cancel();
            }
            self.cancel_all();
            self.jobs.abort_all();
        }
    }
}

async fn update_phase(db: &DispatcherDb, task: &str, phase: &str) -> Result<()> {
    let (db, task, phase) = (db.clone(), task.to_string(), phase.to_string());
    tokio::task::spawn_blocking(move || db.set_tool_task_phase(&task, &phase)).await?
}

fn is_composite(name: &str) -> bool {
    matches!(name, "call_sub_agent" | "run_tool_program")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn completion(event_id: i64, tool_run_id: &str) -> ToolCompletion {
        ToolCompletion {
            event_id,
            tool_run_id: tool_run_id.into(),
            tool_name: "read_file".into(),
            tool_call_id: format!("call-{tool_run_id}"),
            dispatch_round: 1,
            agent_run_id: "run".into(),
            scope_id: "scope".into(),
            status: "succeeded".into(),
            error_kind: None,
            fatal: false,
            retryable: false,
            display_content: "ok".into(),
            context_payload: "ok".into(),
            result_mode: "inline".into(),
            usage_json: None,
            delivery_message_id: None,
            observed_request_step: None,
        }
    }

    /// 共享调度器下 `take_completion` 只取自己的那条：其它叶子的结算必须留在
    /// `ready` 里等各自宿主取走（整体 clear 会把它们丢掉）。
    #[tokio::test]
    async fn take_completion_removes_only_the_target_entry() {
        let dir = crate::test_util::TempDirGuard::new("rig-scheduler-take");
        let db = DispatcherDb::new(dir.path().join("jkbot.sqlite3")).expect("open temp db");
        let (_cancel_tx, cancel) = watch::channel(false);
        let mut scheduler = TaskScheduler::new(
            db,
            "workspace".into(),
            cancel,
            crate::agent::rig_ext::tool_result::prepare::raw_preparer(),
            tauri::ipc::Channel::new(|_| Ok(())),
            None,
        );
        scheduler.ready.insert(1, completion(1, "first"));
        scheduler.ready.insert(2, completion(2, "second"));

        let taken = scheduler.take_completion("first").expect("目标结算可取走");
        assert_eq!(taken.tool_run_id, "first");
        assert_eq!(taken.event_id, 1);
        assert_eq!(scheduler.ready.len(), 1, "另一条结算必须仍留在 ready 中");
        assert_eq!(
            scheduler.ready.get(&2).map(|c| c.tool_run_id.as_str()),
            Some("second")
        );
        assert!(
            scheduler.take_completion("first").is_none(),
            "同一结算不得被取两次"
        );
        assert!(!scheduler.has_jobs(), "未入队时没有在途 job");
    }

    /// 返回的 cancel sender 必须由调用方持有：sender 一掉线，接收端的
    /// `changed()` 立即按「通道关闭 = 取消」收口。
    #[allow(clippy::type_complexity)]
    fn wait_scheduler(
        dir_name: &str,
    ) -> (
        crate::test_util::TempDirGuard,
        watch::Sender<bool>,
        TaskScheduler,
    ) {
        let dir = crate::test_util::TempDirGuard::new(dir_name);
        let db = DispatcherDb::new(dir.path().join("jkbot.sqlite3")).expect("open temp db");
        let (cancel_tx, cancel) = watch::channel(false);
        let scheduler = TaskScheduler::new(
            db,
            "workspace".into(),
            cancel,
            crate::agent::rig_ext::tool_result::prepare::raw_preparer(),
            tauri::ipc::Channel::new(|_| Ok(())),
            None,
        );
        (dir, cancel_tx, scheduler)
    }

    fn pending_call(task_id: &str) -> ToolCall {
        ToolCall::from_wire(
            format!("call-{task_id}"),
            rig::message::ToolFunction {
                name: "read_file".into(),
                arguments: serde_json::json!({}),
            },
        )
    }

    /// 回归：排队预算从审查完成后起算。通用审查 + 用户确认最长可达 180s，
    /// 若 deadline 从 enqueue 起算，用户确认放行时预算可能已耗尽，工具会在
    /// 资源空闲的情况下莫名报「排队超时」。
    #[tokio::test(start_paused = true)]
    async fn queue_deadline_starts_after_review_completes() {
        use crate::agent::rig_ext::r#loop::surface::ToolCallGuard;

        #[derive(Clone)]
        struct SlowReviewPolicy;
        #[async_trait::async_trait]
        impl ToolExecutionPolicy for SlowReviewPolicy {
            async fn before_call(
                &self,
                _tool: &PortableDynamicTool,
                _call: &ToolCall,
            ) -> ToolCallGuard {
                tokio::time::sleep(Duration::from_secs(90)).await;
                ToolCallGuard { rejection: None }
            }
        }

        let (_dir, _cancel_tx, mut scheduler) = wait_scheduler("rig-queue-after-review");
        let tool = PortableDynamicTool::new(
            "read_file",
            "test",
            serde_json::json!({"type": "object"}),
            |_| Box::pin(async { Ok(rig::tool::ToolOutput::text("ok")) }),
        );
        let ids = scheduler
            .enqueue(
                &[pending_call("review")],
                &[tool],
                &SlowReviewPolicy,
                &[RigToolResultPolicy::new(false)],
                1,
                "anchor",
            )
            .await
            .unwrap();
        scheduler.wait_for_batch(&ids).await.unwrap();
        let completion = scheduler.take_completion(&ids[0]).expect("必须产生结算");
        assert_eq!(
            completion.status, "succeeded",
            "审查耗时不得挤占排队预算：{:?}",
            completion.error_kind
        );
    }

    /// 纯同步强制收口：忽略取消且永不结算的病态 worker，drain 上限到达后
    /// 必须被 abort 并补齐明确终态——不残留后台任务，不永久占用执行守卫。
    #[tokio::test(start_paused = true)]
    async fn drain_force_settles_pathological_worker() {
        let (_dir, _cancel_tx, mut scheduler) = wait_scheduler("rig-drain-force");
        let tool = PortableDynamicTool::new(
            "read_file",
            "卡死工具",
            serde_json::json!({"type": "object"}),
            |_| {
                Box::pin(async {
                    std::future::pending::<Result<rig::tool::ToolOutput, ToolExecutionError>>()
                        .await
                })
            },
        );
        let ids = scheduler
            .enqueue(
                &[pending_call("stuck")],
                &[tool],
                &super::super::surface::DirectToolExecution,
                &[RigToolResultPolicy::new(false)],
                1,
                "anchor",
            )
            .await
            .unwrap();
        let error = scheduler.drain().await.expect_err("必须报结算未确认");
        assert!(
            format!("{error:#}").contains("结算未确认"),
            "错误应说明结算未确认：{error:#}"
        );
        assert!(!scheduler.has_jobs(), "强制收口后不得残留在途 worker");
        let completion = scheduler.take_completion(&ids[0]).expect("必须补齐终态");
        assert_eq!(completion.status, "failed");
        assert_eq!(
            completion.error_kind.as_deref(),
            Some("external_state_unknown")
        );
    }
}
