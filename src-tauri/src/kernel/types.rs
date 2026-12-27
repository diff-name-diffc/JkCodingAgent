//! `tnbs-agent` 内核协议前端契约 DTO（严格遵循 `proto/tnbs/agent/v1/agent.proto` 字段与语义）。
//!
//! 所有字段与内核 protobuf 消息一一对应，序列化为 camelCase JSON 供 Tauri 命令与 Channel 推送；
//! `KernelThreadSummary` 额外附带客户端分类绑定 `categoryId` / `customTitle` / `kind` 以维持既有会话分类设计。

use serde::{Deserialize, Serialize};

mod mapping;
pub use mapping::*;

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
    pub usage_incomplete: bool,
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
    pub status: Option<String>,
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
    pub usage_incomplete: bool,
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
    pub message: Option<String>,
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
    pub next_page_token: Option<String>,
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kernel::proto::v1::{GetThreadPageResponse, GetThreadResponse};
    use serde_json::json;

    #[test]
    fn paged_history_must_belong_to_thread_and_make_progress() {
        let page = |token: &str| GetThreadPageResponse {
            thread: Some(GetThreadResponse {
                thread_id: "thread".into(),
                record_count: 123,
                ..Default::default()
            }),
            next_page_token: token.into(),
        };
        let first = map_thread_page(page("cursor"), "thread", "").unwrap();
        let json = serde_json::to_value(first).unwrap();
        assert_eq!(json["recordCount"], 123);
        assert_eq!(json["nextPageToken"], "cursor");
        let last = map_thread_page(page(""), "thread", "cursor").unwrap();
        assert_eq!(
            serde_json::to_value(last).unwrap()["nextPageToken"],
            json!(null)
        );
        assert!(map_thread_page(page("cursor"), "thread", "cursor").is_err());
        assert!(map_thread_page(page(""), "other", "").is_err());
        assert!(map_thread_page(Default::default(), "thread", "").is_err());
    }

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
