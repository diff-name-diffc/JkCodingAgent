//! 将内核的线程摘要、历史项和附件转换成桌面端契约。
use super::*;
use crate::agent::db::KernelThreadBinding;
use crate::kernel::proto::v1;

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
                status: c.status,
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
                message: t.message,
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
                usage_incomplete: s.usage_incomplete,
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

pub fn map_thread_page(
    page: v1::GetThreadPageResponse,
    thread_id: &str,
    requested_token: &str,
) -> Result<KernelThreadDetail, String> {
    let raw = page.thread.ok_or("内核未返回历史页")?;
    if raw.thread_id != thread_id {
        return Err("历史页所属线程与请求不一致".into());
    }
    let token = page.next_page_token;
    if !token.is_empty() && token == requested_token {
        return Err("历史分页游标未前进".into());
    }
    Ok(KernelThreadDetail {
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
        next_page_token: (!token.is_empty()).then_some(token),
        model: raw.model,
        archived: raw.archived.unwrap_or(false),
        compressed: raw.compressed,
    })
}
