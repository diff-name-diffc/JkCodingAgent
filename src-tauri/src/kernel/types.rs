//! `tnbs-agent` 内核协议前端契约 DTO（严格遵循 `proto/tnbs/agent/v1/agent.proto` 字段与语义）。
//!
//! 所有字段与内核 protobuf 消息一一对应，序列化为 camelCase JSON 供 Tauri 命令与 Channel 推送；
//! `KernelThreadSummary` 额外附带客户端分类绑定 `categoryId` / `customTitle` / `kind` 以维持既有会话分类设计。

use serde::{Deserialize, Serialize};

use super::proto::v1;
use crate::agent::db::KernelThreadBinding;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelServerInfo {
    pub server_version: String,
    pub protocol_version: String,
    pub capabilities: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelProcessStatus {
    pub running: bool,
    pub pid: Option<u32>,
    pub endpoint: String,
    pub executable_path: String,
    pub data_root: String,
    pub mcp_http_url: String,
    pub app_id: String,
    pub instance_id: String,
    pub server_info: Option<KernelServerInfo>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelThreadSummary {
    pub thread_id: String,
    pub created_at: String,
    pub updated_at: String,
    pub cwd: String,
    pub first_user_message: Option<String>,
    pub running: bool,
    pub project_id: Option<String>,
    pub archived: bool,
    pub compressed: bool,
    /// 客户端侧轻量绑定：`"chat"` | `"project"` | `"architecture"`
    pub kind: String,
    /// 普通聊天分类 ID（项目会话为空串）
    pub category_id: String,
    /// 用户重命名标题；未设置时前端取 `first_user_message` 或「新对话」
    pub custom_title: Option<String>,
    /// 展示标题（`custom_title` 优先，其次 `first_user_message` 首行截断，兜底「新对话」）
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelThreadListPage {
    pub threads: Vec<KernelThreadSummary>,
    pub next_page_token: String,
    pub archived: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelThreadOrigin {
    pub root_thread_id: String,
    pub created_at: String,
    pub cwd: String,
    pub originator: String,
    pub agent_version: String,
    pub forked_from: Option<String>,
    pub forked_from_ordinal_exclusive: Option<u64>,
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelInputOrigin {
    pub turn_id: String,
    pub request_id: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelThreadInput {
    pub origin: Option<KernelInputOrigin>,
    pub status: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelThreadInputs {
    pub turn_id: String,
    pub accepting: bool,
    pub inputs: Vec<KernelThreadInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelUserInputOption {
    pub id: String,
    pub label: String,
    pub description: Option<String>,
    pub recommended: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelUserInputRequested {
    pub call_id: String,
    pub question: String,
    pub options: Vec<KernelUserInputOption>,
    pub timeout_ms: u64,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelMediaAttachment {
    pub id: String,
    pub mime_type: String,
    pub byte_size: u64,
    pub width: u32,
    pub height: u32,
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelTokenUsage {
    pub input_tokens: u64,
    pub cached_input_tokens: u64,
    pub output_tokens: u64,
    pub total_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelContextReport {
    pub active_context_tokens: u64,
    pub measured: bool,
    pub context_window_tokens: Option<u64>,
    pub auto_compact_token_limit: Option<u64>,
    pub auto_compaction_exhausted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelContentItem {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_image_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelUserMessageItem {
    pub content: Vec<KernelContentItem>,
    pub origin: Option<KernelInputOrigin>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelAgentMessageItem {
    pub text: String,
    pub subagent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelReasoningItem {
    pub summary: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelCommandExecutionItem {
    pub call_id: String,
    pub command: String,
    pub aggregated_output: Option<String>,
    pub exit_code: Option<i32>,
    pub subagent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelFunctionCallOutputItem {
    pub call_id: String,
    pub name: String,
    pub output: String,
    pub success: Option<bool>,
    pub status: Option<String>,
    pub duration_ms: Option<u64>,
    pub subagent_id: Option<String>,
    pub attachments: Vec<KernelMediaAttachment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelSubagentItem {
    pub subagent_id: String,
    pub task_id: String,
    pub prompt: String,
    pub mcp_tools: Vec<String>,
    pub status: String,
    pub duration_ms: Option<u64>,
    pub model_calls: Option<u64>,
    pub total_tokens: Option<u64>,
    pub error: Option<String>,
    pub model_request_attempts: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelUserInputItem {
    pub call_id: String,
    pub question: String,
    pub options: Vec<KernelUserInputOption>,
    pub timeout_ms: u64,
    pub answer: Option<String>,
    pub selected_option_id: Option<String>,
    pub status: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelTurnSummaryItem {
    pub turn_id: String,
    pub status: String,
    pub failed_tool_calls: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelReviewUpdated {
    pub summary_json: String,
}

/// 对应 `agent.proto` 的 `TurnItem`（`GetThreadResponse.turns[]`）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelTurnItem {
    pub id: String,
    pub turn_id: String,
    pub timestamp: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_message: Option<KernelUserMessageItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_message: Option<KernelAgentMessageItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<KernelReasoningItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command_execution: Option<KernelCommandExecutionItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub function_call_output: Option<KernelFunctionCallOutputItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_compaction: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub turn_summary: Option<KernelTurnSummaryItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subagent: Option<KernelSubagentItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_input: Option<KernelUserInputItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub review_updated: Option<KernelReviewUpdated>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelThreadDetail {
    pub thread_id: String,
    pub origin: Option<KernelThreadOrigin>,
    pub record_count: u64,
    pub turns: Vec<KernelTurnItem>,
    pub model: String,
    pub archived: bool,
    pub compressed: bool,
}

/// 对应 `agent.proto` 的 `ThreadEvent`，直接采用与参考工作台 `chat.js` 一致的 camelCase 负载字段名。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelThreadEvent {
    pub sequence: u64,
    pub thread_id: String,
    pub event_id: String,
    pub timestamp: String,
    pub kind: String,
    pub data: serde_json::Value,
}

/// Tauri `Channel` 承载的流式帧：包装单条 `ThreadEvent` 或流的结束/错误状态（含 gRPC 错误码）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "packet",
    content = "payload"
)]
pub enum KernelStreamPacket {
    Event(KernelThreadEvent),
    End,
    StreamError {
        code: i32,
        code_name: String,
        message: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelMcpToolInfo {
    pub name: String,
    pub description: String,
    pub input_schema_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelMcpSkippedTool {
    pub name: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelMcpServerHealth {
    pub name: String,
    pub healthy: bool,
    pub error: String,
    pub discovered_tool_count: u32,
    pub tools: Vec<KernelMcpToolInfo>,
    pub skipped_tools: Vec<KernelMcpSkippedTool>,
}

pub fn derive_thread_title(custom_title: Option<&str>, first_user_message: Option<&str>) -> String {
    if let Some(t) = custom_title.map(str::trim).filter(|s| !s.is_empty()) {
        return t.to_string();
    }
    if let Some(msg) = first_user_message.map(str::trim).filter(|s| !s.is_empty()) {
        let first_line = msg.lines().next().unwrap_or(msg).trim();
        let clipped: String = first_line.chars().take(36).collect();
        return if first_line.chars().count() > 36 {
            format!("{clipped}…")
        } else {
            clipped
        };
    }
    "新对话".to_string()
}

pub fn map_server_info(raw: v1::GetServerInfoResponse) -> KernelServerInfo {
    KernelServerInfo {
        server_version: raw.server_version,
        protocol_version: raw.protocol_version,
        capabilities: raw.capabilities,
    }
}

pub fn map_thread_summary(
    raw: v1::ThreadSummary,
    binding: Option<&KernelThreadBinding>,
) -> KernelThreadSummary {
    let custom_title = binding.and_then(|b| b.custom_title.clone());
    let title = derive_thread_title(custom_title.as_deref(), raw.first_user_message.as_deref());
    let kind = binding.map(|b| b.kind.clone()).unwrap_or_else(|| {
        if raw
            .project_id
            .as_deref()
            .is_some_and(|pid| !pid.is_empty() && !pid.starts_with("chat."))
        {
            "project".to_string()
        } else {
            "chat".to_string()
        }
    });
    let category_id = binding
        .map(|b| b.category_id.clone())
        .unwrap_or_else(|| "tech".to_string());
    let updated_at = binding
        .map(|b| b.updated_at.clone())
        .unwrap_or_else(|| raw.created_at.clone());
    let project_id = binding
        .filter(|b| !b.project_id.is_empty())
        .map(|b| b.project_id.clone())
        .or(raw.project_id);

    KernelThreadSummary {
        thread_id: raw.thread_id,
        created_at: raw.created_at,
        updated_at,
        cwd: raw.cwd,
        first_user_message: raw.first_user_message,
        running: raw.running,
        project_id,
        archived: raw.archived.unwrap_or(false),
        compressed: raw.compressed,
        kind,
        category_id,
        custom_title,
        title,
    }
}

pub fn map_input_origin(raw: v1::InputOrigin) -> KernelInputOrigin {
    KernelInputOrigin {
        turn_id: raw.turn_id,
        request_id: raw.request_id,
        kind: raw.kind,
    }
}

pub fn map_user_input_option(raw: v1::UserInputOption) -> KernelUserInputOption {
    KernelUserInputOption {
        id: raw.id,
        label: raw.label,
        description: raw.description,
        recommended: raw.recommended,
    }
}

pub fn map_user_input_requested(raw: v1::UserInputRequested) -> KernelUserInputRequested {
    KernelUserInputRequested {
        call_id: raw.call_id,
        question: raw.question,
        options: raw.options.into_iter().map(map_user_input_option).collect(),
        timeout_ms: raw.timeout_ms,
        kind: if raw.kind.is_empty() {
            "clarification".to_string()
        } else {
            raw.kind
        },
    }
}

pub fn map_media_attachment(raw: v1::MediaAttachment) -> KernelMediaAttachment {
    KernelMediaAttachment {
        id: raw.id,
        mime_type: raw.mime_type,
        byte_size: raw.byte_size,
        width: raw.width,
        height: raw.height,
        name: raw.name,
        description: raw.description,
    }
}

pub fn map_turn_item(raw: v1::TurnItem) -> KernelTurnItem {
    use v1::turn_item::Kind;
    let mut item = KernelTurnItem {
        id: raw.id,
        turn_id: raw.turn_id,
        timestamp: raw.timestamp,
        user_message: None,
        agent_message: None,
        reasoning: None,
        command_execution: None,
        function_call_output: None,
        context_compaction: None,
        turn_summary: None,
        subagent: None,
        user_input: None,
        review_updated: None,
    };
    match raw.kind {
        Some(Kind::UserMessage(u)) => {
            item.user_message = Some(KernelUserMessageItem {
                content: u
                    .content
                    .into_iter()
                    .map(|c| {
                        use v1::content_item::Kind as Ck;
                        match c.kind {
                            Some(Ck::InputText(s)) => KernelContentItem {
                                input_text: Some(s),
                                output_text: None,
                                input_image_url: None,
                            },
                            Some(Ck::OutputText(s)) => KernelContentItem {
                                input_text: None,
                                output_text: Some(s),
                                input_image_url: None,
                            },
                            Some(Ck::InputImageUrl(s)) => KernelContentItem {
                                input_text: None,
                                output_text: None,
                                input_image_url: Some(s),
                            },
                            None => KernelContentItem {
                                input_text: None,
                                output_text: None,
                                input_image_url: None,
                            },
                        }
                    })
                    .collect(),
                origin: u.origin.map(map_input_origin),
            });
        }
        Some(Kind::AgentMessage(a)) => {
            item.agent_message = Some(KernelAgentMessageItem {
                text: a.text,
                subagent_id: a.subagent_id,
            });
        }
        Some(Kind::Reasoning(r)) => {
            item.reasoning = Some(KernelReasoningItem { summary: r.summary });
        }
        Some(Kind::CommandExecution(c)) => {
            item.command_execution = Some(KernelCommandExecutionItem {
                call_id: c.call_id,
                command: c.command,
                aggregated_output: c.aggregated_output,
                exit_code: c.exit_code,
                subagent_id: c.subagent_id,
            });
        }
        Some(Kind::FunctionCallOutput(f)) => {
            item.function_call_output = Some(KernelFunctionCallOutputItem {
                call_id: f.call_id,
                name: f.name,
                output: f.output,
                success: f.success,
                status: f.status,
                duration_ms: f.duration_ms,
                subagent_id: f.subagent_id,
                attachments: f
                    .attachments
                    .into_iter()
                    .map(map_media_attachment)
                    .collect(),
            });
        }
        Some(Kind::ContextCompaction(_)) => {
            item.context_compaction = Some(true);
        }
        Some(Kind::TurnSummary(t)) => {
            item.turn_summary = Some(KernelTurnSummaryItem {
                turn_id: t.turn_id,
                status: t.status,
                failed_tool_calls: t.failed_tool_calls,
            });
        }
        Some(Kind::Subagent(s)) => {
            item.subagent = Some(KernelSubagentItem {
                subagent_id: s.subagent_id,
                task_id: s.task_id,
                prompt: s.prompt,
                mcp_tools: s.mcp_tools,
                status: s.status,
                duration_ms: s.duration_ms,
                model_calls: s.model_calls,
                total_tokens: s.total_tokens,
                error: s.error,
                model_request_attempts: s.model_request_attempts,
            });
        }
        Some(Kind::UserInput(u)) => {
            item.user_input = Some(KernelUserInputItem {
                call_id: u.call_id,
                question: u.question,
                options: u.options.into_iter().map(map_user_input_option).collect(),
                timeout_ms: u.timeout_ms,
                answer: u.answer,
                selected_option_id: u.selected_option_id,
                status: u.status,
                kind: if u.kind.is_empty() {
                    "clarification".to_string()
                } else {
                    u.kind
                },
            });
        }
        Some(Kind::ReviewUpdated(r)) => {
            item.review_updated = Some(KernelReviewUpdated {
                summary_json: r.summary_json,
            });
        }
        None => {}
    }
    item
}

pub fn map_thread_detail(raw: v1::GetThreadResponse) -> KernelThreadDetail {
    KernelThreadDetail {
        thread_id: raw.thread_id,
        origin: raw.origin.map(|o| KernelThreadOrigin {
            root_thread_id: o.root_thread_id,
            created_at: o.created_at,
            cwd: o.cwd,
            originator: o.originator,
            agent_version: o.agent_version,
            forked_from: o.forked_from,
            forked_from_ordinal_exclusive: o.forked_from_ordinal_exclusive,
            project_id: o.project_id,
        }),
        record_count: raw.record_count,
        turns: raw.turns.into_iter().map(map_turn_item).collect(),
        model: raw.model,
        archived: raw.archived.unwrap_or(false),
        compressed: raw.compressed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn stream_packet_serializes_camel_case_payload_matching_frontend_contract() {
        let end = serde_json::to_value(KernelStreamPacket::End).unwrap();
        assert_eq!(end, json!({ "packet": "end" }));

        let err = KernelStreamPacket::StreamError {
            code: 14,
            code_name: "Unavailable".to_string(),
            message: "kernel down".to_string(),
        };
        let v = serde_json::to_value(&err).unwrap();
        assert_eq!(
            v,
            json!({
                "packet": "streamError",
                "payload": { "code": 14, "codeName": "Unavailable", "message": "kernel down" }
            })
        );
        let roundtrip: KernelStreamPacket = serde_json::from_value(v).unwrap();
        assert!(
            matches!(roundtrip, KernelStreamPacket::StreamError { code_name, .. } if code_name == "Unavailable")
        );

        let event = KernelStreamPacket::Event(KernelThreadEvent {
            sequence: 3,
            thread_id: "t-1".into(),
            event_id: "e-1".into(),
            timestamp: "2026-12-22T00:00:00Z".into(),
            kind: "turnStarted".into(),
            data: json!({ "turnId": "turn-1" }),
        });
        let ev_json = serde_json::to_value(&event).unwrap();
        assert_eq!(ev_json["packet"], "event");
        assert_eq!(ev_json["payload"]["threadId"], "t-1");
        assert_eq!(ev_json["payload"]["data"]["turnId"], "turn-1");
    }
}
