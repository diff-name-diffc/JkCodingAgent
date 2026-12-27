//! `tnbs-agent` 内核流式 RPC 命令（`SubmitTurn` / `ContinueTurn` / `CompactThread` / `WatchThread` + `CheckMcpServers`）。

use std::path::PathBuf;

use crate::mcp_tools_server::TurnLease;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter};
use tokio_stream::{Stream, StreamExt};
use tonic::Streaming;

use crate::agent::DispatcherState;

use super::client::{format_grpc_status, grpc_code_name};
use super::event_mapper::map_thread_event;
use super::proto::v1::*;
use super::turn_config::{
    assemble_turn_mcp_servers, build_turn_config, turn_tools_and_prompt, PreparedTurnConfig,
};
use super::types::*;
use super::workspace::load_binding;
use super::KernelManager;

#[cfg(test)]
mod tests;

async fn load_turn_context(
    state: &DispatcherState,
    kernel: &KernelManager,
    thread_id: &str,
    model_library_id: Option<String>,
    extra_prompt: Option<String>,
) -> Result<PreparedTurnConfig, String> {
    let binding = load_binding(state, kernel, thread_id).await?;
    let db = state.db().clone();
    let agent_config = state.agent_config();
    let mcp_registry = state.mcp_registry();
    let mcp_url = kernel.mcp_host().url().to_string();
    let mcp_token = kernel.mcp_host().token().to_string();
    tokio::task::spawn_blocking(move || {
        let prepared = build_turn_config(
            &db,
            &agent_config,
            &mcp_registry,
            (&mcp_url, &mcp_token),
            &binding,
            model_library_id.as_deref(),
            extra_prompt.as_deref(),
        )?;
        db.touch_kernel_thread(&binding.thread_id)
            .map_err(|e| format!("更新线程时间失败：{e:#}"))?;
        Ok(prepared)
    })
    .await
    .map_err(|e| format!("组装回合参数任务失败：{e}"))?
}

async fn pump_event_stream(
    stream: Streaming<ThreadEvent>,
    on_event: &Channel<KernelStreamPacket>,
    app: &AppHandle,
    turn: Option<TurnLease>,
) -> Result<(), String> {
    forward_events(stream, on_event, turn, || {
        let _ = app.emit("kernel-threads-changed", ());
    })
    .await
}

async fn forward_events(
    mut stream: impl Stream<Item = Result<ThreadEvent, tonic::Status>> + Unpin,
    on_event: &Channel<KernelStreamPacket>,
    turn: Option<TurnLease>,
    notify: impl Fn(),
) -> Result<(), String> {
    let mut started = false;
    let mut send_error = None;
    let result = loop {
        match stream.next().await {
            Some(Ok(raw)) => {
                if !started {
                    started = true;
                    notify();
                }
                if send_error.is_some() {
                    continue;
                }
                let Some(ev) = map_thread_event(raw) else {
                    continue;
                };
                if let Err(error) = on_event.send(KernelStreamPacket::Event(ev)) {
                    let message = format!("发送内核事件失败：{error}");
                    if turn.is_none() {
                        break Err(message);
                    }
                    // 页面关闭时仍让原始提交流持有 MCP 租约，直到内核回合结束。
                    send_error = Some(message);
                }
            }
            Some(Err(status)) => {
                if send_error.is_none() {
                    let _ = on_event.send(KernelStreamPacket::StreamError {
                        code: status.code() as i32,
                        code_name: grpc_code_name(status.code()).to_string(),
                        message: status.message().to_string(),
                    });
                }
                break Err(format_grpc_status(&status));
            }
            None => {
                if let Some(error) = send_error {
                    break Err(error);
                }
                break on_event
                    .send(KernelStreamPacket::End)
                    .map_err(|e| format!("发送内核流结束通知失败：{e}"));
            }
        }
    };
    if started {
        notify();
    }
    result
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn kernel_submit_turn(
    kernel: tauri::State<'_, KernelManager>,
    state: tauri::State<'_, DispatcherState>,
    app: AppHandle,
    thread_id: String,
    text: String,
    image_ids: Option<Vec<String>>,
    model_library_id: Option<String>,
    extra_instructions: Option<String>,
    debug: Option<bool>,
    on_event: Channel<KernelStreamPacket>,
) -> Result<(), String> {
    // 若用户粘贴了本地图片（chat_images），将其落盘绝对路径附加到文本末尾，方便内核工具或模型直接读取
    let mut final_text = text;
    if let Some(ids) = image_ids.filter(|v| !v.is_empty()) {
        let db = state.db().clone();
        let tid = thread_id.clone();
        let refs = tokio::task::spawn_blocking(move || {
            let image_dir = crate::chat_images::workspace_image_dir(&tid)
                .map_err(|e| format!("解析会话图片目录失败：{e}"))?;
            ids.into_iter()
                .map(|id| {
                    let path = crate::chat_images::resolve_chat_image_by_id(Some(&db), &id)
                        .map_err(|e| format!("解析附图失败：{e}"))?;
                    if path.parent() != Some(image_dir.as_path())
                        || path.is_symlink()
                        || image_dir.is_symlink()
                        || !path.is_file()
                        || !crate::chat_images::is_chat_image_path(&path)
                    {
                        return Err(format!("附图已丢失或不属于当前会话：{id}"));
                    }
                    Ok(format!("- 附图文件：{}", path.display()))
                })
                .collect::<Result<Vec<_>, String>>()
        })
        .await
        .map_err(|e| format!("读取附图任务失败：{e}"))??;
        final_text = format!("{final_text}\n\n[附加图片路径]\n{}", refs.join("\n"));
    }

    let mut prepared = load_turn_context(
        &state,
        &kernel,
        &thread_id,
        model_library_id,
        extra_instructions,
    )
    .await?;

    let turn = kernel
        .mcp_host()
        .turns
        .bind(&thread_id, &mut prepared.mcp_meta);

    let body = SubmitTurnRequest {
        target: Some(submit_turn_request::Target::ThreadId(thread_id)),
        text: final_text,
        context: None,
        model: prepared.model,
        context_window_tokens: prepared.context_window_tokens,
        mcp_servers: prepared.mcp_servers,
        skill_paths: prepared.skill_paths,
        debug: debug.unwrap_or(false),
        base_instructions: None,
        additional_instructions: prepared.additional_instructions,
        mcp_meta: prepared.mcp_meta,
        execution_mode: ExecutionMode::Standard as i32,
        review_options: None,
    };

    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel.grpc().model_request(body, &prepared.auth)?;
    let stream = client
        .submit_turn(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();

    pump_event_stream(stream, &on_event, &app, Some(turn)).await
}

#[tauri::command]
pub async fn kernel_continue_turn(
    kernel: tauri::State<'_, KernelManager>,
    state: tauri::State<'_, DispatcherState>,
    app: AppHandle,
    thread_id: String,
    model_library_id: Option<String>,
    debug: Option<bool>,
    on_event: Channel<KernelStreamPacket>,
) -> Result<(), String> {
    let mut prepared =
        load_turn_context(&state, &kernel, &thread_id, model_library_id, None).await?;
    let turn = kernel
        .mcp_host()
        .turns
        .bind(&thread_id, &mut prepared.mcp_meta);
    let body = ContinueTurnRequest {
        thread_id,
        context: None,
        model: prepared.model,
        context_window_tokens: prepared.context_window_tokens,
        mcp_servers: prepared.mcp_servers,
        skill_paths: prepared.skill_paths,
        debug: debug.unwrap_or(false),
        base_instructions: None,
        additional_instructions: prepared.additional_instructions,
        mcp_meta: prepared.mcp_meta,
        execution_mode: ExecutionMode::Unspecified as i32,
        review_options: None,
    };

    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel.grpc().model_request(body, &prepared.auth)?;
    let stream = client
        .continue_turn(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();

    pump_event_stream(stream, &on_event, &app, Some(turn)).await
}

#[tauri::command]
pub async fn kernel_compact_thread(
    kernel: tauri::State<'_, KernelManager>,
    state: tauri::State<'_, DispatcherState>,
    app: AppHandle,
    thread_id: String,
    model_library_id: Option<String>,
    on_event: Channel<KernelStreamPacket>,
) -> Result<(), String> {
    let prepared = load_turn_context(&state, &kernel, &thread_id, model_library_id, None).await?;
    let body = CompactThreadRequest {
        thread_id,
        model: prepared.model,
        context_window_tokens: prepared.context_window_tokens,
    };

    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel.grpc().model_request(body, &prepared.auth)?;
    let stream = client
        .compact_thread(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();

    pump_event_stream(stream, &on_event, &app, None).await
}

#[tauri::command]
pub async fn kernel_watch_thread(
    kernel: tauri::State<'_, KernelManager>,
    app: AppHandle,
    thread_id: String,
    on_event: Channel<KernelStreamPacket>,
) -> Result<(), String> {
    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel
        .grpc()
        .identity_request(WatchThreadRequest { thread_id }, None)?;
    let stream = client
        .watch_thread(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();

    pump_event_stream(stream, &on_event, &app, None).await
}

#[tauri::command]
pub async fn kernel_check_mcp_servers(
    kernel: tauri::State<'_, KernelManager>,
    state: tauri::State<'_, DispatcherState>,
    thread_id: Option<String>,
    project_path: Option<String>,
) -> Result<Vec<KernelMcpServerHealth>, String> {
    // 健康检查只解析工具配置，不应触发模型选择、创建会话目录或改变列表排序。
    let (cwd, kind, category_id) = if let Some(tid) = thread_id.filter(|s| !s.trim().is_empty()) {
        let binding = load_binding(&state, &kernel, &tid).await?;
        (
            PathBuf::from(binding.cwd),
            binding.kind,
            binding.category_id,
        )
    } else if let Some(path) = project_path.as_deref().filter(|s| !s.trim().is_empty()) {
        (
            state.validate_project_workspace(path).await?,
            "project".to_string(),
            String::new(),
        )
    } else {
        (
            state.agent_config().root_dir,
            "global".to_string(),
            String::new(),
        )
    };
    let db = state.db().clone();
    let reg = state.mcp_registry();
    let url = kernel.mcp_host().url().to_string();
    let token = kernel.mcp_host().token().to_string();
    let (cwd, mcp_servers) = tokio::task::spawn_blocking(move || {
        let allowed = if kind == "global" {
            None
        } else {
            let settings = db
                .get_settings_v2()
                .map_err(|e| format!("读取工具设置失败：{e:#}"))?;
            Some(turn_tools_and_prompt(&db, &settings, &kind, &category_id)?.0)
        };
        let servers =
            assemble_turn_mcp_servers(&reg, (&url, &token), &kind, &cwd, allowed.as_deref())?;
        Ok::<_, String>((cwd.display().to_string(), servers))
    })
    .await
    .map_err(|e| format!("构造 MCP 检查参数失败：{e}"))??;

    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel
        .grpc()
        .identity_request(CheckMcpServersRequest { cwd, mcp_servers }, None)?;
    let resp = client
        .check_mcp_servers(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();

    Ok(resp
        .servers
        .into_iter()
        .map(|s| KernelMcpServerHealth {
            name: s.name,
            healthy: s.healthy,
            error: s.error,
            discovered_tool_count: s.discovered_tool_count,
            tools: s
                .tools
                .into_iter()
                .map(|t| KernelMcpToolInfo {
                    name: t.name,
                    description: t.description,
                    input_schema_json: t.input_schema_json,
                })
                .collect(),
            skipped_tools: s
                .skipped_tools
                .into_iter()
                .map(|sk| KernelMcpSkippedTool {
                    name: sk.name,
                    reason: sk.reason,
                })
                .collect(),
        })
        .collect())
}
