//! `tnbs-agent` 内核线程管理、上下文查询、用户输入/审批与纠偏 Tauri 命令（Unary + 附件读取）。

use chrono::Utc;
use tauri::{AppHandle, Emitter};

use crate::agent::db::KernelThreadBinding;
use crate::agent::DispatcherState;
use crate::browser::BrowserManager;

use super::client::{format_grpc_status, sanitize_tnbs_token_id};
use super::proto::v1::*;
use super::turn_config::prepare_thread_cwd;
use super::types::*;
use super::KernelManager;

mod attachment;
mod list;
use list::ThreadFilter;

#[tauri::command]
pub async fn kernel_status(
    kernel: tauri::State<'_, KernelManager>,
    auto_start: Option<bool>,
) -> Result<KernelProcessStatus, String> {
    if auto_start.unwrap_or(true) {
        let _ = kernel.process().ensure_started().await;
    }
    Ok(kernel.status().await)
}

#[tauri::command]
pub async fn kernel_restart(
    kernel: tauri::State<'_, KernelManager>,
) -> Result<KernelProcessStatus, String> {
    kernel
        .process()
        .restart()
        .await
        .map_err(|e| format!("{e:#}"))?;
    Ok(kernel.status().await)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn kernel_create_thread(
    kernel: tauri::State<'_, KernelManager>,
    state: tauri::State<'_, DispatcherState>,
    app: AppHandle,
    kind: String,
    category_id: Option<String>,
    project_id: Option<String>,
    project_path: Option<String>,
    title: Option<String>,
) -> Result<KernelThreadSummary, String> {
    let db = state.db().clone();
    let app_root = state.agent_config().root_dir;
    let proj_id_raw = project_id.unwrap_or_default();
    let project_path = match kind.as_str() {
        "project" => {
            let raw = project_path
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "项目会话必须提供项目路径".to_string())?;
            if proj_id_raw.trim().is_empty() {
                return Err("项目会话必须提供项目 ID".into());
            }
            Some(state.validate_project_workspace(raw).await?)
        }
        "chat" | "architecture" if proj_id_raw.is_empty() => None,
        "chat" | "architecture" => return Err("非项目会话不能绑定项目 ID".into()),
        _ => return Err(format!("未知线程类型：{kind}")),
    };

    let (cwd_path, resolved_cat, resolved_kind) = tokio::task::spawn_blocking({
        let db = db.clone();
        let project_id = proj_id_raw.clone();
        move || {
            let prepared = prepare_thread_cwd(
                &db,
                &app_root,
                &kind,
                category_id.as_deref(),
                project_path.as_deref().and_then(std::path::Path::to_str),
            )?;
            if kind == "project" {
                super::workspace::check_project(&db, &project_id, &prepared.0)?;
            }
            Ok::<_, String>(prepared)
        }
    })
    .await
    .map_err(|e| format!("准备线程工作目录任务失败：{e}"))??;

    let cwd_str = cwd_path.to_string_lossy().into_owned();
    let trace_project_id = if resolved_kind == "project" && !proj_id_raw.is_empty() {
        Some(sanitize_tnbs_token_id(&proj_id_raw))
    } else if !resolved_cat.is_empty() {
        Some(sanitize_tnbs_token_id(&format!("chat.{resolved_cat}")))
    } else {
        None
    };

    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel.grpc().identity_request(
        CreateThreadRequest {
            cwd: cwd_str.clone(),
        },
        trace_project_id.as_deref(),
    )?;
    let created = client
        .create_thread(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();

    let now_iso = Utc::now().to_rfc3339();
    let custom_title = title
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty() && *t != "新对话" && *t != "新会话")
        .map(str::to_string);

    let binding = KernelThreadBinding {
        thread_id: created.thread_id.clone(),
        kind: resolved_kind.clone(),
        category_id: resolved_cat.clone(),
        project_id: proj_id_raw.clone(),
        custom_title: custom_title.clone(),
        cwd: cwd_str.clone(),
        created_at: now_iso.clone(),
        updated_at: now_iso.clone(),
    };

    let saved = tokio::task::spawn_blocking(move || db.insert_created_thread(&binding))
        .await
        .map_err(|e| format!("保存线程绑定任务失败：{e}"))
        .and_then(|result| result.map_err(|e| format!("保存线程绑定失败：{e:#}")));
    if let Err(error) = saved {
        // 不让创建失败的空线程变成没有归属与工具策略的孤儿。
        let req = kernel.grpc().identity_request(
            DeleteThreadRequest {
                thread_id: created.thread_id.clone(),
            },
            None,
        )?;
        return match client.delete_thread(req).await {
            Ok(_) => Err(error),
            Err(status) => Err(format!(
                "{error}；回收新线程 {} 失败：{}",
                created.thread_id,
                format_grpc_status(&status)
            )),
        };
    }

    let summary = KernelThreadSummary {
        thread_id: created.thread_id,
        created_at: now_iso.clone(),
        updated_at: now_iso,
        cwd: cwd_str,
        first_user_message: None,
        running: false,
        project_id: (!proj_id_raw.is_empty()).then_some(proj_id_raw),
        archived: false,
        compressed: false,
        kind: resolved_kind,
        category_id: resolved_cat,
        title: derive_thread_title(custom_title.as_deref(), None),
        custom_title,
    };

    let _ = app.emit("kernel-thread-updated", summary.clone());
    Ok(summary)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn kernel_list_threads(
    kernel: tauri::State<'_, KernelManager>,
    state: tauri::State<'_, DispatcherState>,
    kind: Option<String>,
    category_id: Option<String>,
    project_id: Option<String>,
    project_path: Option<String>,
    archived: Option<bool>,
    page_size: Option<u32>,
    page_token: Option<String>,
) -> Result<KernelThreadListPage, String> {
    let filter = ThreadFilter {
        kind,
        category_id,
        project_id,
        project_path,
        archived,
        needle: None,
    };
    filter
        .fetch(
            &kernel,
            &state,
            page_size.unwrap_or(200),
            page_token.unwrap_or_default(),
        )
        .await
}

#[tauri::command]
pub async fn kernel_search_threads(
    kernel: tauri::State<'_, KernelManager>,
    state: tauri::State<'_, DispatcherState>,
    query: String,
    kind: String,
    project_id: Option<String>,
    project_path: Option<String>,
) -> Result<Vec<KernelThreadSummary>, String> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return Ok(Vec::new());
    }
    let filter = ThreadFilter {
        kind: Some(kind),
        category_id: None,
        project_id,
        project_path,
        archived: Some(false),
        needle: Some(needle),
    };
    Ok(filter
        .fetch(&kernel, &state, 200, String::new())
        .await?
        .threads)
}

#[tauri::command]
pub async fn kernel_get_thread(
    kernel: tauri::State<'_, KernelManager>,
    thread_id: String,
    page_token: Option<String>,
) -> Result<KernelThreadDetail, String> {
    const TURNS_PER_PAGE: u32 = 20;
    let (mut client, _) = kernel.ensure_client().await?;
    kernel
        .grpc()
        .thread_page(
            &mut client,
            thread_id,
            TURNS_PER_PAGE,
            page_token.unwrap_or_default(),
        )
        .await
}

#[tauri::command]
pub async fn kernel_delete_thread(
    kernel: tauri::State<'_, KernelManager>,
    state: tauri::State<'_, DispatcherState>,
    browser_manager: tauri::State<'_, BrowserManager>,
    app: AppHandle,
    thread_id: String,
) -> Result<(), String> {
    let result = super::cleanup::delete(
        &state,
        &kernel,
        &browser_manager,
        super::cleanup::Target::Thread(thread_id),
    )
    .await;
    let _ = app.emit("kernel-threads-changed", ());
    result.map(|_| ())
}

#[tauri::command]
pub async fn kernel_set_thread_category(
    state: tauri::State<'_, DispatcherState>,
    app: AppHandle,
    thread_id: String,
    category_id: String,
) -> Result<(), String> {
    let db = state.db().clone();
    tokio::task::spawn_blocking(move || db.set_kernel_thread_category(&thread_id, &category_id))
        .await
        .map_err(|e| format!("更新线程分类任务失败：{e}"))?
        .map_err(|e| format!("更新线程分类失败：{e:#}"))?;
    let _ = app.emit("kernel-threads-changed", ());
    Ok(())
}

#[tauri::command]
pub async fn kernel_get_context_report(
    kernel: tauri::State<'_, KernelManager>,
    thread_id: String,
) -> Result<KernelContextReport, String> {
    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel
        .grpc()
        .identity_request(GetContextReportRequest { thread_id }, None)?;
    let r = client
        .get_context_report(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();
    Ok(KernelContextReport {
        active_context_tokens: r.active_context_tokens,
        measured: r.measured,
        context_window_tokens: r.context_window_tokens,
        auto_compact_token_limit: r.auto_compact_token_limit,
        auto_compaction_exhausted: r.auto_compaction_exhausted,
    })
}

#[tauri::command]
pub async fn kernel_read_attachment(
    kernel: tauri::State<'_, KernelManager>,
    thread_id: String,
    attachment_id: String,
) -> Result<String, String> {
    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel.grpc().identity_request(
        ReadAttachmentRequest {
            thread_id,
            attachment_id,
        },
        None,
    )?;
    let stream = client
        .read_attachment(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();
    attachment::read_data_url(stream, super::client::MAX_DECODE_BYTES).await
}

#[tauri::command]
pub async fn kernel_cancel_turn(
    kernel: tauri::State<'_, KernelManager>,
    thread_id: String,
) -> Result<bool, String> {
    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel
        .grpc()
        .identity_request(CancelTurnRequest { thread_id }, None)?;
    let resp = client
        .cancel_turn(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();
    Ok(resp.cancelled)
}

#[tauri::command]
pub async fn kernel_steer_turn(
    kernel: tauri::State<'_, KernelManager>,
    thread_id: String,
    expected_turn_id: String,
    request_id: String,
    text: String,
) -> Result<KernelThreadInput, String> {
    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel.grpc().identity_request(
        SteerTurnRequest {
            thread_id,
            expected_turn_id,
            request_id,
            text,
        },
        None,
    )?;
    let r = client
        .steer_turn(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();
    Ok(KernelThreadInput {
        origin: r.origin.map(map_input_origin),
        status: r.status,
        text: r.text,
    })
}

#[tauri::command]
pub async fn kernel_get_thread_inputs(
    kernel: tauri::State<'_, KernelManager>,
    thread_id: String,
    expected_turn_id: Option<String>,
) -> Result<KernelThreadInputs, String> {
    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel.grpc().identity_request(
        GetThreadInputsRequest {
            thread_id,
            expected_turn_id: expected_turn_id.unwrap_or_default(),
        },
        None,
    )?;
    let r = client
        .get_thread_inputs(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();
    Ok(KernelThreadInputs {
        turn_id: r.turn_id,
        accepting: r.accepting,
        inputs: r
            .inputs
            .into_iter()
            .map(|i| KernelThreadInput {
                origin: i.origin.map(map_input_origin),
                status: i.status,
                text: i.text,
            })
            .collect(),
    })
}

#[tauri::command]
pub async fn kernel_cancel_pending_input(
    kernel: tauri::State<'_, KernelManager>,
    thread_id: String,
    expected_turn_id: String,
    request_id: String,
) -> Result<KernelThreadInput, String> {
    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel.grpc().identity_request(
        CancelPendingInputRequest {
            thread_id,
            expected_turn_id,
            request_id,
        },
        None,
    )?;
    let r = client
        .cancel_pending_input(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();
    Ok(KernelThreadInput {
        origin: r.origin.map(map_input_origin),
        status: r.status,
        text: r.text,
    })
}

#[tauri::command]
pub async fn kernel_get_pending_user_input(
    kernel: tauri::State<'_, KernelManager>,
    thread_id: String,
) -> Result<Option<KernelUserInputRequested>, String> {
    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel
        .grpc()
        .identity_request(GetPendingUserInputRequest { thread_id }, None)?;
    let r = client
        .get_pending_user_input(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();
    Ok(r.pending.map(map_user_input_requested))
}

#[tauri::command]
pub async fn kernel_resolve_user_input(
    kernel: tauri::State<'_, KernelManager>,
    thread_id: String,
    call_id: String,
    option_id: Option<String>,
    text: Option<String>,
) -> Result<bool, String> {
    let answer = if let Some(opt) = option_id.filter(|s| !s.trim().is_empty()) {
        Some(resolve_user_input_request::Answer::OptionId(opt))
    } else if let Some(txt) = text.filter(|s| !s.trim().is_empty()) {
        Some(resolve_user_input_request::Answer::Text(txt))
    } else {
        return Err("回答内容不能为空".to_string());
    };

    let (mut client, _) = kernel.ensure_client().await?;
    let req = kernel.grpc().identity_request(
        ResolveUserInputRequest {
            thread_id,
            call_id,
            answer,
        },
        None,
    )?;
    let r = client
        .resolve_user_input(req)
        .await
        .map_err(|s| format_grpc_status(&s))?
        .into_inner();
    Ok(r.accepted)
}
