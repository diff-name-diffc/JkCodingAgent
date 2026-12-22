use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;

use anyhow::{anyhow, Context, Result};
use chrono::Utc;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::watch;
use tokio::time::{timeout, Duration};
use uuid::Uuid;

use crate::agent::chat_workspace::ChatWorkspace;
use crate::agent::config::resolve_home_dir;
use crate::agent::db::{DispatcherDb, PythonCodeRunRecord};
use crate::agent::llm_client::{chat_completion, ChatMessage, PurposeModelSpec};
use crate::agent::DispatcherState;
use crate::shared::truncate_for_display;

const RUN_TIMEOUT_SECS: u64 = 60;
const INSTALL_TIMEOUT_SECS: u64 = 120;
/// 单次解释请求超时。
const EXPLAIN_TIMEOUT_SECS: u64 = 30;
const MAX_OUTPUT_CHARS: usize = 24_000;

#[derive(Default)]
pub struct PythonRunnerState {
    active_runs: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PythonRunEvent {
    pub event: String,
    pub run_id: String,
    pub workspace_id: String,
    pub message_id: String,
    pub code_block_index: u32,
    pub data: Value,
}

#[derive(Debug)]
struct CommandOutput {
    status_code: Option<i32>,
    stdout: String,
    stderr: String,
    timed_out: bool,
    cancelled: bool,
}

#[derive(Debug)]
struct RunPaths {
    root: PathBuf,
    venv: PathBuf,
    run_dir: PathBuf,
    main_py: PathBuf,
    temp_dir: Option<PathBuf>,
}

mod agent;
pub(crate) mod commands;
mod workspace;
use agent::run_python_agent;
/// 项目摘要模型槽位规格（Python 运行结果教学解释专用）。
/// url/key/model 任一缺失即报错，不回退到主聊天模型。
fn resolve_summary_spec(db: &DispatcherDb) -> Result<PurposeModelSpec> {
    let settings = db.get_settings_v2()?;
    let model_config = settings
        .project
        .summary_model_configs
        .iter()
        .find(|config| config.active)
        .or_else(|| settings.project.summary_model_configs.first())
        .cloned()
        .ok_or_else(|| anyhow!("摘要模型未配置。请先在 Aha 设置中配置项目摘要模型。"))?;
    if model_config.url.trim().is_empty()
        || model_config.api_key.trim().is_empty()
        || model_config.model.trim().is_empty()
    {
        anyhow::bail!("摘要模型未完整配置。Python 执行解释不会回退到主聊天模型。");
    }
    Ok(PurposeModelSpec {
        api_key: model_config.api_key,
        api_base: model_config.url,
        model: model_config.model,
        max_tokens: Some(4096),
        context_window: model_config.context_window.map(u64::from),
        temperature: 0.1,
        enable_thinking: false,
    })
}

async fn explain_result(
    spec: &PurposeModelSpec,
    record: &PythonCodeRunRecord,
    extra_instruction: Option<&str>,
) -> Result<String> {
    let prompt = format!(
        "你是 Python 教学助理。请基于代码和运行结果，用简体中文给出简洁但有教学价值的解释。\n\
         必须包含：1) 运行结果说明；2) 关键代码解释；3) 如果失败，指出错误原因和修复建议。\n\
         不要编造未出现的输出。\n{}\n\n代码：\n```python\n{}\n```\n\nstdout:\n{}\n\nstderr:\n{}\n\n状态：{}",
        extra_instruction.unwrap_or(""),
        record.code,
        record.stdout,
        record.stderr,
        record.status,
    );
    let response = timeout(
        Duration::from_secs(EXPLAIN_TIMEOUT_SECS),
        chat_completion(
            spec,
            Some(&prompt),
            vec![ChatMessage::user("请按以上要求给出解释。")],
            spec.max_tokens,
        ),
    )
    .await
    .map_err(|_| anyhow!("生成 Python 教学解释超时"))?
    .context("生成 Python 教学解释失败")?;
    Ok(response.text.trim().to_string())
}

fn apply_python_output(record: &mut PythonCodeRunRecord, output: &CommandOutput) {
    record.stdout = output.stdout.clone();
    record.stderr = output.stderr.clone();
    if output.timed_out {
        append_line(&mut record.stderr, "Python 执行超时，进程已终止。");
    }
    if output.cancelled {
        append_line(&mut record.stderr, "Python 执行已停止。");
    }
    record.updated_at = Utc::now().to_rfc3339();
}

fn format_command_result(output: &CommandOutput) -> String {
    format!(
        "exit_code: {:?}\ntimed_out: {}\ncancelled: {}\nstdout:\n{}\n\nstderr:\n{}",
        output.status_code, output.timed_out, output.cancelled, output.stdout, output.stderr
    )
}

fn command_succeeded(output: &CommandOutput) -> bool {
    output.status_code == Some(0) && !output.timed_out && !output.cancelled
}

fn first_non_empty(value: &str, fallback: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        truncate_for_display(trimmed, 2000, "\n...[错误已截断]")
    }
}

fn append_line(target: &mut String, line: &str) {
    if !target.is_empty() && !target.ends_with('\n') {
        target.push('\n');
    }
    target.push_str(line);
}

/// 后续状态只更新已有且 run_id 匹配的记录，不能复活已清理的消息/结果。
async fn update_run_record(db: &DispatcherDb, record: &PythonCodeRunRecord) -> Result<()> {
    if !persist_existing_run_record(db, record).await? {
        anyhow::bail!("Python 执行记录已被清理或替换，已停止回写");
    }
    Ok(())
}

async fn persist_existing_run_record(
    db: &DispatcherDb,
    record: &PythonCodeRunRecord,
) -> Result<bool> {
    let db = db.clone();
    let record = record.clone();
    tokio::task::spawn_blocking(move || db.update_python_code_run(&record))
        .await
        .map_err(|error| anyhow!("spawn_blocking 失败: {error}"))?
}

async fn mark_stopped(
    db: &DispatcherDb,
    app: &AppHandle,
    record: &mut PythonCodeRunRecord,
) -> Result<()> {
    record.status = "stopped".to_string();
    record.updated_at = Utc::now().to_rfc3339();
    update_run_record(db, record).await?;
    emit_run_event(app, record, "stopped", json!({ "record": record.clone() }));
    Ok(())
}

async fn persist_and_emit(
    db: &DispatcherDb,
    app: &AppHandle,
    record: &PythonCodeRunRecord,
    event: &str,
    data: Value,
) -> Result<()> {
    update_run_record(db, record).await?;
    emit_run_event(app, record, event, data);
    Ok(())
}
fn emit_run_event(app: &AppHandle, record: &PythonCodeRunRecord, event: &str, data: Value) {
    let _ = app.emit(
        "python-run-event",
        PythonRunEvent {
            event: event.to_string(),
            run_id: record.run_id.clone(),
            workspace_id: record.workspace_id.clone(),
            message_id: record.message_id.clone(),
            code_block_index: record.code_block_index,
            data,
        },
    );
}

mod runtime;
use runtime::{
    cancellation_requested, code_hash, ensure_uv_available, ensure_venv, prepare_paths,
    run_python_file_streaming, PythonRunEventCtx,
};

#[cfg(test)]
#[path = "python_runner/tests.rs"]
mod tests;
