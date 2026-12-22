//! `tnbs-agent` 内核流式 RPC 命令（`SubmitTurn` / `ContinueTurn` / `CompactThread` / `WatchThread` + `CheckMcpServers`）。

use std::path::PathBuf;

use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter};
use tokio_stream::StreamExt;
use tonic::Streaming;

use crate::agent::DispatcherState;

use super::client::{format_grpc_status, grpc_code_name};
use super::event_mapper::map_thread_event;
use super::proto::v1::*;
use super::turn_config::{build_turn_config, PreparedTurnConfig};
use super::types::*;
use super::KernelManager;

async fn load_turn_context(
    state: &DispatcherState,
    kernel: &KernelManager,
    thread_id: &str,
    model_library_id: Option<String>,
    extra_prompt: Option<String>,
) -> Result<PreparedTurnConfig, String> {
    let (mut client, _) = kernel.ensure_client().await?;
    let get_req = kernel.grpc().identity_request(
        GetThreadRequest {
            thread_id: thread_id.to_string(),
        },
        None,
    )?;
    let thread = client
        .get_thread(get_req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();
    let cwd_str = thread
        .origin
        .as_ref()
        .map(|o| o.cwd.clone())
        .unwrap_or_default();

    let db = state.db().clone();
    let agent_config = state.agent_config();
    let mcp_registry = state.mcp_registry();
    let mcp_url = kernel.mcp_http_url().to_string();
    let tid = thread_id.to_string();

    tokio::task::spawn_blocking(move || {
        let binding = db.get_kernel_thread_binding(&tid).ok().flatten();
        let cwd = if !cwd_str.is_empty() {
            PathBuf::from(cwd_str)
        } else if let Some(ref b) = binding {
            PathBuf::from(&b.cwd)
        } else {
            agent_config.root_dir.clone()
        };
        let _ = db.touch_kernel_thread(&tid);
        build_turn_config(
            &db,
            &agent_config,
            &mcp_registry,
            &mcp_url,
            &tid,
            &cwd,
            binding.as_ref(),
            model_library_id.as_deref(),
            extra_prompt.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("组装回合参数任务失败：{e}"))?
}

async fn pump_event_stream(
    mut stream: Streaming<ThreadEvent>,
    on_event: &Channel<KernelStreamPacket>,
    app: &AppHandle,
) -> Result<(), String> {
    let _ = app.emit("kernel-threads-changed", ());
    loop {
        match stream.next().await {
            Some(Ok(raw)) => {
                if let Some(ev) = map_thread_event(raw) {
                    let _ = on_event.send(KernelStreamPacket::Event(ev));
                }
            }
            Some(Err(status)) => {
                let code = status.code() as i32;
                let code_name = grpc_code_name(status.code()).to_string();
                let message = status.message().to_string();
                let _ = on_event.send(KernelStreamPacket::StreamError {
                    code,
                    code_name: code_name.clone(),
                    message: message.clone(),
                });
                let _ = app.emit("kernel-threads-changed", ());
                return Err(format!("{code_name}: {message}"));
            }
            None => {
                let _ = on_event.send(KernelStreamPacket::End);
                let _ = app.emit("kernel-threads-changed", ());
                return Ok(());
            }
        }
    }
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
    auto_approve: Option<bool>,
    debug: Option<bool>,
    on_event: Channel<KernelStreamPacket>,
) -> Result<(), String> {
    // 若用户粘贴了本地图片（chat_images），将其落盘绝对路径附加到文本末尾，方便内核工具或模型直接读取
    let mut final_text = text;
    if let Some(ids) = image_ids.filter(|v| !v.is_empty()) {
        let db = state.db().clone();
        let paths: Vec<String> = tokio::task::spawn_blocking(move || {
            ids.into_iter()
                .filter_map(|id| {
                    crate::chat_images::resolve_chat_image_by_id(Some(&db), &id)
                        .ok()
                        .map(|p| p.display().to_string())
                })
                .collect()
        })
        .await
        .unwrap_or_default();
        if !paths.is_empty() {
            let refs = paths
                .into_iter()
                .map(|p| format!("- 附图文件：{p}"))
                .collect::<Vec<_>>()
                .join("\n");
            final_text = format!("{final_text}\n\n[附加图片路径]\n{refs}");
        }
    }

    let mut prepared = load_turn_context(
        &state,
        &kernel,
        &thread_id,
        model_library_id,
        extra_instructions,
    )
    .await?;

    prepared.mcp_meta.insert(
        "auto_approve".to_string(),
        auto_approve.unwrap_or(false).to_string(),
    );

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

    pump_event_stream(stream, &on_event, &app).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn kernel_continue_turn(
    kernel: tauri::State<'_, KernelManager>,
    state: tauri::State<'_, DispatcherState>,
    app: AppHandle,
    thread_id: String,
    model_library_id: Option<String>,
    auto_approve: Option<bool>,
    debug: Option<bool>,
    on_event: Channel<KernelStreamPacket>,
) -> Result<(), String> {
    let mut prepared =
        load_turn_context(&state, &kernel, &thread_id, model_library_id, None).await?;
    prepared.mcp_meta.insert(
        "auto_approve".to_string(),
        auto_approve.unwrap_or(false).to_string(),
    );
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

    pump_event_stream(stream, &on_event, &app).await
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

    pump_event_stream(stream, &on_event, &app).await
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

    pump_event_stream(stream, &on_event, &app).await
}

#[tauri::command]
pub async fn kernel_check_mcp_servers(
    kernel: tauri::State<'_, KernelManager>,
    state: tauri::State<'_, DispatcherState>,
    thread_id: Option<String>,
    project_path: Option<String>,
) -> Result<Vec<KernelMcpServerHealth>, String> {
    let (cwd, mcp_servers) = if let Some(tid) = thread_id.filter(|s| !s.trim().is_empty()) {
        let prepared = load_turn_context(&state, &kernel, &tid, None, None).await?;
        let cwd = state
            .db()
            .get_kernel_thread_binding(&tid)
            .ok()
            .flatten()
            .map(|b| b.cwd)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| state.agent_config().root_dir.display().to_string());
        (cwd, prepared.mcp_servers)
    } else {
        let cwd_path = project_path
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| state.agent_config().root_dir.clone());
        let db = state.db().clone();
        let cfg = state.agent_config();
        let reg = state.mcp_registry();
        let url = kernel.mcp_http_url().to_string();
        let cwd_clone = cwd_path.clone();
        let prepared = tokio::task::spawn_blocking(move || {
            build_turn_config(
                &db,
                &cfg,
                &reg,
                &url,
                "mcp-check",
                &cwd_clone,
                None,
                None,
                None,
            )
        })
        .await
        .map_err(|e| format!("构造 MCP 检查参数失败：{e}"))??;
        (cwd_path.display().to_string(), prepared.mcp_servers)
    };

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
