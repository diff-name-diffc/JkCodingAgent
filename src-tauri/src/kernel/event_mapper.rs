//! `ThreadEvent` → `KernelThreadEvent` 映射（独立子模块，保持单文件 ≤ 500 行）。

use serde_json::{json, Value};

use super::proto::v1;
use super::types::{
    map_input_origin, map_media_attachment, map_user_input_requested, KernelThreadEvent,
    KernelTokenUsage,
};

pub fn map_thread_event(raw: v1::ThreadEvent) -> Option<KernelThreadEvent> {
    use v1::thread_event::Payload;
    let payload = raw.payload?;
    let (kind, data): (&str, Value) = match payload {
        Payload::TurnAccepted(_) => ("turnAccepted", json!({})),
        Payload::ThreadConfigured(d) => (
            "threadConfigured",
            json!({
                "threadId": d.thread_id,
                "cwd": d.cwd,
                "model": d.model,
                "toolsEnabled": d.tools_enabled,
                "warnings": d.warnings,
                "gatewayUrl": d.gateway_url,
                "executionMode": d.execution_mode,
            }),
        ),
        Payload::TurnStarted(d) => ("turnStarted", json!({ "turnId": d.turn_id })),
        Payload::TurnComplete(d) => (
            "turnComplete",
            json!({
                "turnId": d.turn_id,
                "lastAgentMessage": d.last_agent_message,
            }),
        ),
        Payload::TurnFailed(d) => (
            "turnFailed",
            json!({
                "turnId": d.turn_id,
                "message": d.message,
                "cancelled": d.cancelled,
            }),
        ),
        Payload::UserMessage(d) => (
            "userMessage",
            json!({
                "message": d.message,
                "origin": d.origin.map(map_input_origin),
            }),
        ),
        Payload::AgentMessage(d) => (
            "agentMessage",
            json!({
                "message": d.message,
                "subagentId": d.subagent_id,
                "itemId": d.item_id,
            }),
        ),
        Payload::AgentMessageDelta(d) => (
            "agentMessageDelta",
            json!({
                "itemId": d.item_id,
                "delta": d.delta,
                "subagentId": d.subagent_id,
            }),
        ),
        Payload::Reasoning(d) => (
            "reasoning",
            json!({
                "summary": d.summary,
                "itemId": d.item_id,
            }),
        ),
        Payload::FunctionCallArgumentsDelta(d) => (
            "functionCallArgumentsDelta",
            json!({
                "itemId": d.item_id,
                "delta": d.delta,
                "subagentId": d.subagent_id,
            }),
        ),
        Payload::ToolCallDecision(d) => (
            "toolCallDecision",
            json!({
                "callId": d.call_id,
                "name": d.name,
                "cwd": d.cwd,
                "source": d.source,
                "decision": d.decision,
                "sandboxPolicy": d.sandbox_policy,
            }),
        ),
        Payload::ToolCallBegin(d) => (
            "toolCallBegin",
            json!({
                "callId": d.call_id,
                "name": d.name,
                "arguments": d.arguments,
                "subagentId": d.subagent_id,
            }),
        ),
        Payload::ToolCallEnd(d) => (
            "toolCallEnd",
            json!({
                "callId": d.call_id,
                "name": d.name,
                "output": d.output,
                "success": d.success,
                "status": d.status,
                "durationMs": d.duration_ms,
                "subagentId": d.subagent_id,
                "attachments": d.attachments.into_iter().map(map_media_attachment).collect::<Vec<_>>(),
            }),
        ),
        Payload::UserInputRequested(d) => (
            "userInputRequested",
            serde_json::to_value(map_user_input_requested(d)).unwrap_or(Value::Null),
        ),
        Payload::UserInputResolved(d) => (
            "userInputResolved",
            json!({
                "callId": d.call_id,
                "answer": d.answer,
                "selectedOptionId": d.selected_option_id,
                "status": d.status,
                "automatic": d.automatic,
            }),
        ),
        Payload::ContextCompactionStarted(d) => (
            "contextCompactionStarted",
            json!({
                "operationId": d.operation_id,
                "automatic": d.automatic,
            }),
        ),
        Payload::ContextCompactionTrimmed(d) => (
            "contextCompactionTrimmed",
            json!({
                "operationId": d.operation_id,
                "removedItems": d.removed_items,
                "remainingItems": d.remaining_items,
            }),
        ),
        Payload::ContextCompactionRetry(d) => (
            "contextCompactionRetry",
            json!({
                "operationId": d.operation_id,
                "attempt": d.attempt,
                "message": d.message,
            }),
        ),
        Payload::ContextCompacted(d) => (
            "contextCompacted",
            json!({
                "operationId": d.operation_id,
                "replacementItems": d.replacement_items,
            }),
        ),
        Payload::ContextCompactionFailed(d) => (
            "contextCompactionFailed",
            json!({
                "operationId": d.operation_id,
                "message": d.message,
            }),
        ),
        Payload::TokenCount(d) => (
            "tokenCount",
            json!({
                "totalTokens": d.total_tokens,
                "activeContextTokens": d.active_context_tokens,
                "usageIncomplete": d.usage_incomplete,
            }),
        ),
        Payload::Warning(d) => ("warning", json!({ "message": d.message })),
        Payload::Error(d) => ("error", json!({ "message": d.message })),
        Payload::ReviewUpdated(d) => ("reviewUpdated", json!({ "summaryJson": d.summary_json })),
        Payload::SubagentStarted(d) => (
            "subagentStarted",
            json!({
                "subagentId": d.subagent_id,
                "parentCallId": d.parent_call_id,
                "taskId": d.task_id,
                "prompt": d.prompt,
                "mcpTools": d.mcp_tools,
            }),
        ),
        Payload::SubagentCompleted(d) => (
            "subagentCompleted",
            json!({
                "subagentId": d.subagent_id,
                "status": d.status,
                "durationMs": d.duration_ms,
                "modelCalls": d.model_calls,
                "inputTokens": d.input_tokens,
                "cachedInputTokens": d.cached_input_tokens,
                "outputTokens": d.output_tokens,
                "totalTokens": d.total_tokens,
                "error": d.error,
                "modelRequestAttempts": d.model_request_attempts,
                "usageIncomplete": d.usage_incomplete,
            }),
        ),
        Payload::ModelDebug(d) => (
            "modelDebug",
            json!({
                "turnId": d.turn_id,
                "callId": d.call_id,
                "attempt": d.attempt,
                "phase": d.phase,
                "timestamp": d.timestamp,
                "model": d.model,
                "subagentId": d.subagent_id,
                "durationMs": d.duration_ms,
                "requestJson": d.request_json,
                "responseJson": d.response_json,
                "errorJson": d.error_json,
            }),
        ),
        Payload::EventsDropped(d) => ("eventsDropped", json!({ "count": d.count })),
        Payload::TurnFinished(d) => (
            "turnFinished",
            json!({
                "finalMessage": d.final_message,
                "usage": d.usage.map(|u| KernelTokenUsage {
                    input_tokens: u.input_tokens,
                    cached_input_tokens: u.cached_input_tokens,
                    output_tokens: u.output_tokens,
                    total_tokens: u.total_tokens,
                    usage_incomplete: u.usage_incomplete,
                }),
                "modelCalls": d.model_calls,
                "modelRequestAttempts": d.model_request_attempts,
            }),
        ),
        Payload::CompactFinished(d) => ("compactFinished", json!({ "summary": d.summary })),
    };

    Some(KernelThreadEvent {
        sequence: raw.sequence,
        thread_id: raw.thread_id,
        event_id: raw.event_id,
        timestamp: raw.timestamp,
        kind: kind.to_string(),
        data,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use v1::thread_event::Payload;

    fn wrap(payload: Payload) -> v1::ThreadEvent {
        v1::ThreadEvent {
            sequence: 42,
            thread_id: "thread-9".to_string(),
            event_id: "evt-1".to_string(),
            timestamp: "2026-12-22T08:00:00Z".to_string(),
            payload: Some(payload),
        }
    }

    #[test]
    fn missing_payload_returns_none() {
        let mut raw = wrap(Payload::TurnStarted(v1::TurnStarted {
            turn_id: "t".into(),
        }));
        raw.payload = None;
        assert!(map_thread_event(raw).is_none());
    }

    #[test]
    fn turn_lifecycle_and_usage_events_map_expected_fields() {
        let started = map_thread_event(wrap(Payload::TurnStarted(v1::TurnStarted {
            turn_id: "turn-1".into(),
        })))
        .unwrap();
        assert_eq!(started.kind, "turnStarted");
        assert_eq!(started.data, json!({ "turnId": "turn-1" }));
        assert_eq!(started.sequence, 42);
        assert_eq!(started.thread_id, "thread-9");
        assert_eq!(started.event_id, "evt-1");

        let failed = map_thread_event(wrap(Payload::TurnFailed(v1::TurnFailed {
            turn_id: "turn-1".into(),
            message: "boom".into(),
            cancelled: true,
        })))
        .unwrap();
        assert_eq!(failed.kind, "turnFailed");
        assert_eq!(failed.data["message"], "boom");
        assert_eq!(failed.data["cancelled"], true);

        let finished = map_thread_event(wrap(Payload::TurnFinished(v1::TurnFinished {
            final_message: "done".into(),
            usage: Some(v1::TokenUsage {
                input_tokens: 100,
                cached_input_tokens: 40,
                output_tokens: 20,
                total_tokens: 120,
                usage_incomplete: true,
            }),
            model_calls: 3,
            model_request_attempts: Some(4),
        })))
        .unwrap();
        assert_eq!(finished.kind, "turnFinished");
        assert_eq!(finished.data["finalMessage"], "done");
        assert_eq!(finished.data["modelCalls"], 3);
        assert_eq!(
            finished.data["usage"],
            json!({
                "inputTokens": 100,
                "cachedInputTokens": 40,
                "outputTokens": 20,
                "totalTokens": 120,
                "usageIncomplete": true,
            })
        );

        let no_usage = map_thread_event(wrap(Payload::TurnFinished(v1::TurnFinished {
            usage: None,
            ..Default::default()
        })))
        .unwrap();
        assert!(no_usage.data["usage"].is_null());
    }

    #[test]
    fn maps_tool_begin_end_and_subagent_lifecycle() {
        let begin = map_thread_event(wrap(Payload::ToolCallBegin(v1::ToolCallBegin {
            call_id: "call-1".into(),
            name: "ssh_exec".into(),
            arguments: "{\"command\":\"ls\"}".into(),
            subagent_id: Some("sub-1".into()),
        })))
        .unwrap();
        assert_eq!(begin.kind, "toolCallBegin");
        assert_eq!(begin.data["callId"], "call-1");
        assert_eq!(begin.data["subagentId"], "sub-1");

        let end = map_thread_event(wrap(Payload::ToolCallEnd(v1::ToolCallEnd {
            call_id: "call-1".into(),
            name: "ssh_exec".into(),
            output: "file.txt".into(),
            success: false,
            status: "timeout".into(),
            attachments: vec![v1::MediaAttachment {
                id: "sha-1".into(),
                mime_type: "image/png".into(),
                ..Default::default()
            }],
            ..Default::default()
        })))
        .unwrap();
        assert_eq!(end.kind, "toolCallEnd");
        assert_eq!(end.data["success"], false);
        assert_eq!(end.data["status"], "timeout");
        assert!(end.data.get("durationMs").is_some());
        assert_eq!(end.data["attachments"].as_array().unwrap().len(), 1);

        let sub = map_thread_event(wrap(Payload::SubagentStarted(v1::SubagentStarted {
            subagent_id: "sub-1".into(),
            parent_call_id: "call-1".into(),
            task_id: "task-1".into(),
            prompt: "排查".into(),
            mcp_tools: vec!["jk-tools".into()],
        })))
        .unwrap();
        assert_eq!(sub.kind, "subagentStarted");
        assert_eq!(sub.data["parentCallId"], "call-1");
        assert_eq!(sub.data["mcpTools"], json!(["jk-tools"]));

        let sub_done = map_thread_event(wrap(Payload::SubagentCompleted(v1::SubagentCompleted {
            subagent_id: "sub-1".into(),
            status: "completed".into(),
            input_tokens: 500,
            ..Default::default()
        })))
        .unwrap();
        assert_eq!(sub_done.kind, "subagentCompleted");
        assert_eq!(sub_done.data["inputTokens"], 500);
    }
}
