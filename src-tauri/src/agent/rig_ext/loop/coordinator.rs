//! 请求边界的确定性交付和观察确认；此处是聊天消息的唯一写入方。
use super::{
    scheduler::TaskScheduler,
    surface::{RigToolSurface, ToolExecutionPolicy},
};
use crate::agent::{
    common::{emit, UsageTracker},
    db::DispatcherMessageRecord,
    rig_ext::events::AgentEvent,
};
use anyhow::Result;
use rig::{
    completion::Message,
    message::{ToolCall, ToolResult, ToolResultContent, UserContent},
};
use tauri::ipc::Channel;

pub(crate) struct Coordinator {
    pub tasks: TaskScheduler,
    snapshot: Vec<i64>,
    host: super::host::LoopHost,
}

impl Coordinator {
    pub fn new(tasks: TaskScheduler, host: super::host::LoopHost) -> Self {
        Self {
            tasks,
            snapshot: Vec::new(),
            host,
        }
    }
    /// 是否存在未结算或未交付的工作。
    pub fn unsettled(&self) -> bool {
        self.tasks.pending()
            || self
                .tasks
                .ready
                .values()
                .any(|completion| completion.delivery_message_id.is_none())
    }

    pub async fn deliver(
        &mut self,
        messages: &mut Vec<Message>,
        ids: &mut Vec<Option<String>>,
        events: &Channel<AgentEvent>,
        usage: &mut UsageTracker,
    ) -> Result<()> {
        self.tasks.collect_ready().await?;
        self.snapshot.clear();
        let mut chars = 0;
        let mut delivered = Vec::new();
        for completion in self.tasks.ready.values_mut() {
            if completion.delivery_message_id.is_none() {
                let size = completion.context_payload.chars().count();
                if chars > 0 && chars + size > 32_000 {
                    break;
                }
                let record = self
                    .host
                    .deliver(
                        &self.tasks.db,
                        &self.tasks.workspace,
                        &completion.scope_id,
                        completion,
                    )
                    .await?;
                chars += size;
                let payload = if record.role == "tool" {
                    serde_json::json!({"kind":"tool_completion","task_id":completion.tool_run_id,
                        "tool_call_id":completion.tool_call_id, "status":completion.status,
                        "context_payload":completion.context_payload})
                    .to_string()
                } else {
                    record.context_payload.clone().unwrap_or_default()
                };
                messages.push(Message::user(payload));
                ids.push(Some(record.id.clone()));
                completion.delivery_message_id = Some(record.id.clone());
                if let Some(call) = self.tasks.calls.get(&completion.tool_run_id) {
                    finish(events, call, &record);
                    delivered.push(completion.tool_run_id.clone());
                }
                if let Some(json) = completion.usage_json.take() {
                    usage.record(&serde_json::from_str(&json)?);
                }
            }
            self.snapshot.push(completion.event_id);
        }
        for task in delivered {
            self.tasks.delivered(&task);
        }
        Ok(())
    }

    pub async fn observed(&mut self, step: u64) -> Result<()> {
        let ids = self.snapshot.clone();
        if ids.is_empty() {
            return Ok(());
        }
        let mut scopes = std::collections::BTreeMap::<(String, String), Vec<i64>>::new();
        for event in ids {
            let completion = self
                .tasks
                .ready
                .get(&event)
                .ok_or_else(|| anyhow::anyhow!("观察快照事件缺失：{event}"))?;
            scopes
                .entry((completion.agent_run_id.clone(), completion.scope_id.clone()))
                .or_default()
                .push(event);
        }
        for ((run, scope), ids) in scopes {
            self.host
                .observe(self.tasks.db.clone(), run, scope, i64::try_from(step)?, ids)
                .await?;
        }
        for id in self.snapshot.drain(..) {
            self.tasks.ready.remove(&id);
        }
        Ok(())
    }

    /// 整批不执行、统一文本立即应答：逐调用落库 + 发 `ToolFinished`（G9-07：
    /// 已发 `ToolPlanned` 的调用必须可达终态，否则前端 live-tool-activity
    /// 悬挂幽灵卡片）+ 回灌 rig 消息。既用于 dispatch 的准入/登记拒绝，
    /// 也用于决策层的协议混批与独占批拒绝。
    pub(super) async fn settle_unexecuted_batch(
        &self,
        calls: &[ToolCall],
        text: &str,
        events: &Channel<AgentEvent>,
    ) -> Result<(Vec<UserContent>, Option<String>)> {
        let mut results = Vec::new();
        let mut last = None;
        for call in calls {
            let record = self
                .host
                .reject(&self.tasks.db, &self.tasks.workspace, call, text)
                .await?;
            finish(events, call, &record);
            last = Some(record.id);
            results.push(tool_reply(call, text));
        }
        Ok((results, last))
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn dispatch<P: ToolExecutionPolicy + Clone + 'static>(
        &mut self,
        calls: &[ToolCall],
        surface: &RigToolSurface,
        policy: &P,
        round: u64,
        anchor: &str,
        events: &Channel<AgentEvent>,
        usage: &mut UsageTracker,
    ) -> Result<(Vec<UserContent>, Option<String>)> {
        if let Some(call) = calls
            .iter()
            .find(|call| surface.find(&call.function.name).is_none())
        {
            let text = format!("错误：未注册的工具：{}；本批未执行", call.function.name);
            return self.settle_unexecuted_batch(calls, &text, events).await;
        }
        let tools = calls
            .iter()
            .map(|call| {
                surface
                    .find(&call.function.name)
                    .cloned()
                    .ok_or_else(|| anyhow::anyhow!("未注册工具：{}", call.function.name))
            })
            .collect::<Result<Vec<_>>>()?;
        let policies = calls
            .iter()
            .map(|call| surface.policy_for(&call.function.name))
            .collect::<Vec<_>>();
        let ids = match self
            .tasks
            .enqueue(calls, &tools, policy, &policies, round, anchor)
            .await
        {
            Ok(ids) => ids,
            Err(error) if error.is::<super::budgets::AdmissionError>() => {
                let message = crate::shared::error::ensure_error_prefix(&error.to_string());
                return self
                    .settle_unexecuted_batch(calls, &format!("{message}；本批未执行"), events)
                    .await;
            }
            Err(error) => {
                self.settle_unexecuted_batch(
                    calls,
                    &format!("错误：工具批次登记失败，本批未执行：{error}"),
                    events,
                )
                .await?;
                return Err(error);
            }
        };
        // 并行 worker 已全部结算后再按模型声明顺序应答；取消/基础设施失败也先
        // 配齐本批最终工具结果，不再产生 accepted 或迟到的 runtime 完成通知。
        let execution_error = self.tasks.wait_for_batch(&ids).await.err();
        let mut contents = Vec::new();
        let mut last = None;
        for (id, call) in ids.iter().zip(calls) {
            let event = self
                .tasks
                .ready
                .values()
                .find(|r| &r.tool_run_id == id)
                .map(|r| r.event_id)
                .ok_or_else(|| anyhow::anyhow!("工具批次缺少最终结算：{id}"))?;
            let completion = self
                .tasks
                .ready
                .get(&event)
                .ok_or_else(|| anyhow::anyhow!("工具结算事件缺失：{event}"))?;
            let record = self
                .host
                .reply(&self.tasks.db, &self.tasks.workspace, id, call, completion)
                .await?;
            contents.push(tool_reply(
                call,
                record.context_payload.as_deref().unwrap_or_default(),
            ));
            last = Some(record.id.clone());
            if let Some(row) = self.tasks.ready.get_mut(&event) {
                row.delivery_message_id = Some(record.id.clone());
                if let Some(json) = row.usage_json.take() {
                    usage.record(&serde_json::from_str(&json)?);
                }
            }
            self.tasks.delivered(id);
            finish(events, call, &record);
        }
        if let Some(error) = execution_error {
            return Err(error);
        }
        Ok((contents, last))
    }
}

pub(crate) fn tool_reply(call: &ToolCall, content: &str) -> UserContent {
    UserContent::ToolResult(ToolResult {
        call: call.id.clone(),
        provider: call.provider.clone(),
        name: call.function.name.clone(),
        content: vec![ToolResultContent::text(content)],
    })
}

fn finish(events: &Channel<AgentEvent>, call: &ToolCall, record: &DispatcherMessageRecord) {
    emit(
        events,
        AgentEvent::ToolFinished {
            task_id: record.tool_task_id.clone(),
            tool_call_id: call.wire_call_id().into(),
            name: call.function.name.clone(),
            arguments: call.function.arguments.to_string(),
            display_text: record.plain_text(),
            context_payload: if record.role == "runtime" {
                serde_json::from_str::<serde_json::Value>(
                    record.context_payload.as_deref().unwrap_or_default(),
                )
                .ok()
                .and_then(|value| value["context_payload"].as_str().map(str::to_string))
                .unwrap_or_else(|| record.context_payload.clone().unwrap_or_default())
            } else {
                record.context_payload.clone().unwrap_or_default()
            },
            result_mode: record.tool_result_mode.clone().unwrap_or_default(),
            detail_refs: record.tool_artifacts.clone(),
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn undelivered_completion_blocks_closing() {
        let dir = crate::test_util::TempDirGuard::new("coordinator-undelivered");
        let db = crate::agent::db::DispatcherDb::new(dir.path().join("jkbot.sqlite3")).unwrap();
        let (_cancel_tx, cancel) = tokio::sync::watch::channel(false);
        let mut scheduler = TaskScheduler::new(
            db,
            "workspace".into(),
            cancel,
            crate::agent::rig_ext::tool_result::prepare::raw_preparer(),
            Channel::new(|_| Ok(())),
            None,
        );
        let completion = crate::agent::db::tool_completions::ToolCompletion {
            event_id: 1,
            tool_run_id: "task".into(),
            tool_name: "read_file".into(),
            tool_call_id: "call".into(),
            dispatch_round: 0,
            agent_run_id: "run".into(),
            scope_id: "scope".into(),
            status: "succeeded".into(),
            error_kind: None,
            fatal: false,
            retryable: false,
            display_content: "done".into(),
            context_payload: "done".into(),
            result_mode: "raw".into(),
            usage_json: None,
            delivery_message_id: None,
            observed_request_step: None,
        };
        scheduler.ready.insert(1, completion);
        let mut coordinator = Coordinator::new(scheduler, super::super::host::LoopHost::Memory);
        assert!(coordinator.unsettled());
        coordinator.tasks.ready.remove(&1);
        assert!(!coordinator.unsettled());
    }
}
