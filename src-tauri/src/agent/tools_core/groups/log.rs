//! 日志快照调查业务工具组（`ToolGroup::LogSnapshot`）。

use serde_json::json;

use crate::agent::log_snapshot::query::{
    LogReadRequest, LogSearchRequest, MatchMode, OutputMode, SearchEngine,
};
use crate::agent::log_snapshot::store::SnapshotStore;
use crate::agent::tool_error::ToolError;
use crate::agent::tools_core::dispatcher::ToolDispatcher;
use crate::agent::tools_core::{log_schemas, BusinessToolSpec, ToolGroup, ToolOutput};
use crate::shared::path::{boolish_arg, string_arg, string_list_arg, u64_arg, usize_arg};

pub(super) fn register(dispatcher: &mut ToolDispatcher) {
    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_log_discover",
            group: ToolGroup::LogSnapshot,
            description: "发现日志来源但不读取正文：列出 SSH 服务器容器，并检查远端/本地日志文件是否存在及大小。返回的 source 可直接用于 ssh_log_snapshot_update。先发现再同步，避免无选择地下载大目录。",
            input_schema: log_schemas::log_discover_parameters(),
        },
        |ctx| {
            Box::pin(async move {
                crate::agent::tools_core::log_discover::run(&ctx.deps, &ctx.args).await
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_log_snapshot_update",
            group: ToolGroup::LogSnapshot,
            description: "创建或覆盖更新日志快照，自动完成同步与 FTS5 索引构建。",
            input_schema: log_schemas::log_update_parameters(),
        },
        |ctx| {
            Box::pin(async move {
                let sources: Vec<crate::agent::log_snapshot::model::LogSource> = ctx
                    .args
                    .get("sources")
                    .cloned()
                    .map(serde_json::from_value)
                    .transpose()
                    .map_err(|e| ToolError::new(format!("错误：sources 参数无效：{e}")))?
                    .unwrap_or_default();
                let options = crate::agent::log_snapshot::model::UpdateOptions {
                    snapshot_id: string_arg(&ctx.args, "snapshot_id"),
                    label: string_arg(&ctx.args, "label"),
                    sources,
                    since: string_arg(&ctx.args, "since"),
                    until: string_arg(&ctx.args, "until"),
                    tail: u64_arg(&ctx.args, "tail"),
                    max_total_bytes: u64_arg(&ctx.args, "max_total_bytes")
                        .unwrap_or(crate::agent::log_snapshot::model::DEFAULT_MAX_TOTAL_BYTES),
                    timeout_secs: u64_arg(&ctx.args, "timeout_secs")
                        .unwrap_or(crate::agent::log_snapshot::model::DEFAULT_UPDATE_TIMEOUT_SECS),
                };
                let update_ctx = crate::agent::log_snapshot::update::UpdateContext {
                    workspace_id: ctx.deps.workspace_id.clone(),
                    session_root: ctx.deps.session_root.clone(),
                    extra_allowed_dirs: ctx.deps.extra_allowed_dirs.clone(),
                    ssh_manager: ctx.deps.ssh_manager.clone(),
                };
                let status = ctx
                    .deps
                    .log_snapshots
                    .start_update(update_ctx, options)
                    .await
                    .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                ToolOutput::json_pretty(&status)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_log_snapshot_status",
            group: ToolGroup::LogSnapshot,
            description: "查询会话日志快照列表或指定快照的更新状态。",
            input_schema: log_schemas::log_status_parameters(),
        },
        |ctx| {
            Box::pin(async move {
                let snapshot_id = string_arg(&ctx.args, "snapshot_id");
                let wait_secs = usize_arg(&ctx.args, "wait_secs").unwrap_or(0).min(30) as u64;
                let store = SnapshotStore::new(
                    ctx.deps.session_root.clone(),
                    ctx.deps.workspace_id.clone(),
                );
                match snapshot_id.as_deref() {
                    Some(id) => {
                        let status = ctx
                            .deps
                            .log_snapshots
                            .status(store, id, wait_secs)
                            .await
                            .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                        ToolOutput::json_pretty(&status)
                    }
                    None => {
                        let list = ctx
                            .deps
                            .log_snapshots
                            .list(store)
                            .await
                            .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                        ToolOutput::json_pretty(&list)
                    }
                }
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_log_snapshot_cancel",
            group: ToolGroup::LogSnapshot,
            description: "取消指定日志快照的进行中更新任务。",
            input_schema: log_schemas::log_cancel_parameters(),
        },
        |ctx| {
            Box::pin(async move {
                let snapshot_id = string_arg(&ctx.args, "snapshot_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 snapshot_id"))?;
                let cancelled = ctx
                    .deps
                    .log_snapshots
                    .cancel(&ctx.deps.workspace_id, &snapshot_id)
                    .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                ToolOutput::json_pretty(&json!({
                    "snapshot_id": snapshot_id,
                    "cancelled": cancelled
                }))
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_log_search",
            group: ToolGroup::LogSnapshot,
            description: "在已发布日志快照中按字面量（FTS5 trigram）或正则精确检索。",
            input_schema: log_schemas::log_search_parameters(),
        },
        |ctx| {
            Box::pin(async move {
                let snapshot_id = string_arg(&ctx.args, "snapshot_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 snapshot_id"))?;
                if ctx.args.get("pattern").is_some() && ctx.args.get("patterns").is_some() {
                    return Err(ToolError::new("错误：pattern 和 patterns 只能提供其一")
                        .with_code("invalid_args"));
                }
                let patterns =
                    string_list_arg(&ctx.args, "pattern", "patterns").map_err(ToolError::new)?;
                let match_mode = match string_arg(&ctx.args, "match_mode").as_deref() {
                    Some("regex") => MatchMode::Regex,
                    _ => MatchMode::Fixed,
                };
                let output_mode = match string_arg(&ctx.args, "output_mode").as_deref() {
                    Some("files") => OutputMode::Files,
                    Some("count") => OutputMode::Count,
                    _ => OutputMode::Matches,
                };
                let engine = match string_arg(&ctx.args, "engine").as_deref() {
                    Some("scan") => SearchEngine::Scan,
                    _ => SearchEngine::Auto,
                };
                let file_ids = ctx
                    .args
                    .get("file_ids")
                    .and_then(serde_json::Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(crate::shared::path::integer_u64)
                            .collect()
                    })
                    .unwrap_or_default();
                let query = LogSearchRequest {
                    snapshot_id,
                    patterns,
                    match_mode,
                    case_sensitive: boolish_arg(&ctx.args, "case_sensitive").unwrap_or(false),
                    output_mode,
                    engine,
                    file_ids,
                    context_before: usize_arg(&ctx.args, "context_before").unwrap_or(0),
                    context_after: usize_arg(&ctx.args, "context_after").unwrap_or(0),
                    max_matches: usize_arg(&ctx.args, "max_matches").unwrap_or(50),
                    max_files: usize_arg(&ctx.args, "max_files").unwrap_or(50),
                    max_line_chars: usize_arg(&ctx.args, "max_line_chars").unwrap_or(2000),
                    cursor: string_arg(&ctx.args, "cursor"),
                };
                let store = SnapshotStore::new(
                    ctx.deps.session_root.clone(),
                    ctx.deps.workspace_id.clone(),
                );
                let result = ctx
                    .deps
                    .log_snapshots
                    .search(store, query, None)
                    .await
                    .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                ToolOutput::json_pretty(&result)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_log_read",
            group: ToolGroup::LogSnapshot,
            description: "按行号或字节偏移分页精读日志快照原文。",
            input_schema: log_schemas::log_read_parameters(),
        },
        |ctx| {
            Box::pin(async move {
                let snapshot_id = string_arg(&ctx.args, "snapshot_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 snapshot_id"))?;
                let file_id = u64_arg(&ctx.args, "file_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 file_id"))?;
                let query = LogReadRequest {
                    snapshot_id,
                    file_id,
                    line_number: u64_arg(&ctx.args, "line_number"),
                    before: usize_arg(&ctx.args, "before").unwrap_or(0),
                    after: usize_arg(&ctx.args, "after").unwrap_or(99),
                    byte_offset: u64_arg(&ctx.args, "byte_offset"),
                    max_bytes: usize_arg(&ctx.args, "max_bytes").unwrap_or(65536),
                    max_line_chars: usize_arg(&ctx.args, "max_line_chars").unwrap_or(2000),
                };
                let store = SnapshotStore::new(
                    ctx.deps.session_root.clone(),
                    ctx.deps.workspace_id.clone(),
                );
                let result = ctx
                    .deps
                    .log_snapshots
                    .read(store, query)
                    .await
                    .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                ToolOutput::json_pretty(&result)
            })
        },
    );
}
