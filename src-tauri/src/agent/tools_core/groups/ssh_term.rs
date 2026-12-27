//! SSH 交互终端业务工具组（`ToolGroup::SshTerm`）。
//!
//! 完备保留 6 个交互终端工具，全部直连 `ssh_tool::term::TermSessionRegistry`。

use serde_json::json;

use crate::agent::tool_error::ToolError;
use crate::agent::tools_core::dispatcher::ToolDispatcher;
use crate::agent::tools_core::hooks::ToolCallContext;
use crate::agent::tools_core::{BusinessToolSpec, ToolGroup, ToolOutput};
use crate::shared::path::{boolish_arg, string_arg, u64_arg, usize_arg};
use crate::ssh_tool::term::{
    TermError, TermOpenParams, TermReadOptions, TmuxPreference, DEFAULT_COLS, DEFAULT_ROWS,
    MAX_WAIT_MS, NEW_LINES_MAX_ROWS, TEXT_MAX_CHARS,
};

fn map_term_err(err: TermError) -> ToolError {
    match err {
        TermError::NotFound(m)
        | TermError::QuotaExceeded(m)
        | TermError::Exited(m)
        | TermError::ExternalStateUnknown(m)
        | TermError::Open(m)
        | TermError::Read(m)
        | TermError::Write(m) => ToolError::new(format!("错误：{m}")),
    }
}

/// 跨对话访问与终端不存在返回同样的错误。
fn terminal(ctx: &ToolCallContext) -> Result<(String, String), ToolError> {
    let id = string_arg(&ctx.args, "term_id")
        .ok_or_else(|| ToolError::new("错误：缺少必填参数 term_id"))?;
    let server = ctx
        .deps
        .term_registry
        .server_for(&ctx.deps.workspace_id, &id)
        .ok_or_else(|| {
            ToolError::new(format!("错误：当前对话中终端不存在或已关闭：{id}"))
                .with_code("term_not_found")
        })?;
    Ok((id, server))
}

/// 已执行操作即使审计落盘失败也不能诱发重复发送，随结果明确给出警告。
async fn record_activity(
    ctx: &ToolCallContext,
    server_id: String,
    command: String,
) -> Option<String> {
    let deps = &ctx.deps;
    deps.ssh_manager
        .record_activity(
            deps.session_root.clone(),
            deps.workspace_id.clone(),
            server_id,
            command,
        )
        .await
        .err()
        .map(|e| format!("写入 SSH 终端审计失败：{e}"))
}

fn append_warning(note: &mut Option<String>, warning: Option<String>) {
    if let Some(warning) = warning {
        *note = Some(match note.take() {
            Some(note) => format!("{note}；{warning}"),
            None => warning,
        });
    }
}

pub(super) fn register(dispatcher: &mut ToolDispatcher) {
    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_term_open",
            group: ToolGroup::SshTerm,
            description: "在指定 SSH 服务器上打开持久化交互终端会话（tmux 优先、avt 兜底）。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "server_id": { "type": "string" },
                    "cols": { "type": "integer", "minimum": 40, "maximum": 200 },
                    "rows": { "type": "integer", "minimum": 10, "maximum": 60 },
                    "command": { "type": "string", "minLength": 1, "maxLength": TEXT_MAX_CHARS, "description": "可选启动交互命令，恢复已有 tmux 时不会重跑" },
                    "tmux": { "type": "string", "enum": ["auto", "required", "off"], "default": "auto" },
                    "tmux_session": { "type": "string", "description": "可选 tmux 会话名（jkagent- 前缀）" }
                },
                "required": ["server_id"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let server_id = string_arg(&ctx.args, "server_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 server_id"))?;
                let cols = usize_arg(&ctx.args, "cols").unwrap_or(DEFAULT_COLS);
                let rows = usize_arg(&ctx.args, "rows").unwrap_or(DEFAULT_ROWS);
                let command = string_arg(&ctx.args, "command");
                let tmux = match string_arg(&ctx.args, "tmux").as_deref() {
                    Some("required") => TmuxPreference::Required,
                    Some("off") => TmuxPreference::Off,
                    _ => TmuxPreference::Auto,
                };
                let tmux_session = string_arg(&ctx.args, "tmux_session");
                let mut payload = ctx
                    .deps
                    .term_registry
                    .open(
                        &ctx.deps.ssh_manager,
                        TermOpenParams {
                            server_id: server_id.clone(),
                            session_id: ctx.deps.workspace_id.clone(),
                            cols,
                            rows,
                            command,
                            tmux,
                            tmux_session,
                        },
                    )
                    .await
                    .map_err(map_term_err)?;
                let activity = match payload.tmux_session.as_deref() {
                    Some(name) => format!("ssh_term_open tmux new -A -s {name} ({cols}x{rows})"),
                    None => format!("ssh_term_open shell ({cols}x{rows})"),
                };
                append_warning(&mut payload.note, record_activity(&ctx, server_id, activity).await);
                ToolOutput::json_pretty(&payload)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_term_read",
            group: ToolGroup::SshTerm,
            description: "读取 SSH 交互终端当前屏幕快照与增量新行。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "term_id": { "type": "string" },
                    "wait_ms": { "type": "integer", "minimum": 0, "maximum": MAX_WAIT_MS, "default": 0 },
                    "wait_for": { "type": "string" },
                    "history_lines": { "type": "integer", "minimum": 1, "maximum": NEW_LINES_MAX_ROWS, "description": "附带最近的历史行，默认不读取历史" },
                    "history_offset": { "type": "integer", "minimum": 0, "description": "从最近一行向前跳过的行数，配合 history_lines 翻页" },
                    "include_ansi": { "type": "boolean", "default": false }
                },
                "required": ["term_id"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let (term_id, _) = terminal(&ctx)?;
                let history = match (usize_arg(&ctx.args, "history_offset"), usize_arg(&ctx.args, "history_lines")) {
                    (offset, Some(lines)) => Some((offset.unwrap_or(0), lines)),
                    (None, None) => None,
                    (Some(_), None) => return Err(ToolError::new("错误：history_offset 必须与 history_lines 一同使用")),
                };
                let options = TermReadOptions {
                    wait_ms: u64_arg(&ctx.args, "wait_ms").unwrap_or(0),
                    wait_for: string_arg(&ctx.args, "wait_for"),
                    include_ansi: boolish_arg(&ctx.args, "include_ansi").unwrap_or(false),
                    history,
                };
                let payload = ctx
                    .deps
                    .term_registry
                    .read(&term_id, &options, None)
                    .await
                    .map_err(map_term_err)?;
                ToolOutput::json_pretty(&payload)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_term_send",
            group: ToolGroup::SshTerm,
            description: "向 SSH 交互终端发送文本或按键输入。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "term_id": { "type": "string" },
                    "text": { "type": "string", "description": "原样发送的文本或按键，单独回车时传空串并设 enter=true" },
                    "enter": { "type": "boolean", "default": false, "description": "在 text 末尾追加一次回车" },
                    "require_paste": { "type": "boolean", "default": false, "description": "要求远端已启用括号粘贴模式，不自动添加粘贴包络" }
                },
                "required": ["term_id", "text"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let (term_id, server_id) = terminal(&ctx)?;
                let mut text = string_arg(&ctx.args, "text")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 text"))?;
                if ctx.args["enter"] == true {
                    text.push('\r');
                }
                if text.is_empty() {
                    return Err(ToolError::new("错误：未指定输入内容，单独回车请设 enter=true"));
                }
                let require_paste = boolish_arg(&ctx.args, "require_paste").unwrap_or(false);
                ctx.deps
                    .term_registry
                    .send_checked(&term_id, &text, require_paste)
                    .await
                    .map_err(map_term_err)?;
                let warning = record_activity(&ctx, server_id, format!("ssh_term_send {term_id} ({} 字符)", text.chars().count())).await;
                ToolOutput::json_pretty(&json!({ "ok": true, "term_id": term_id, "audit_error": warning }))
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_term_resize",
            group: ToolGroup::SshTerm,
            description: "调整 SSH 交互终端行列尺寸。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "term_id": { "type": "string" },
                    "cols": { "type": "integer", "minimum": 40, "maximum": 200 },
                    "rows": { "type": "integer", "minimum": 10, "maximum": 60 }
                },
                "required": ["term_id", "cols", "rows"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let (term_id, _) = terminal(&ctx)?;
                let cols = usize_arg(&ctx.args, "cols")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 cols"))?;
                let rows = usize_arg(&ctx.args, "rows")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 rows"))?;
                ctx.deps
                    .term_registry
                    .resize(&term_id, cols, rows)
                    .await
                    .map_err(map_term_err)?;
                ToolOutput::json_pretty(
                    &json!({ "ok": true, "term_id": term_id, "cols": cols, "rows": rows }),
                )
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_term_close",
            group: ToolGroup::SshTerm,
            description: "关闭 SSH 交互终端句柄（可选同时终止远端 tmux 会话）。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "term_id": { "type": "string" },
                    "kill_tmux": { "type": "boolean", "default": false }
                },
                "required": ["term_id"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let (term_id, server_id) = terminal(&ctx)?;
                let kill_tmux = boolish_arg(&ctx.args, "kill_tmux").unwrap_or(false);
                let mut payload = ctx
                    .deps
                    .term_registry
                    .close(&term_id, kill_tmux)
                    .await
                    .map_err(map_term_err)?;
                let activity = match (kill_tmux, payload.tmux_session.as_deref()) {
                    (true, Some(name)) => format!("ssh_term_close tmux kill-session -t ={name}"),
                    _ => format!("ssh_term_close {term_id}"),
                };
                append_warning(
                    &mut payload.note,
                    record_activity(&ctx, server_id, activity).await,
                );
                ToolOutput::json_pretty(&payload)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_term_list",
            group: ToolGroup::SshTerm,
            description: "列出当前对话内的 SSH 交互终端会话。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "server_id": { "type": "string", "description": "可选过滤指定服务器" }
                }
            }),
        },
        |ctx| {
            Box::pin(async move {
                let server_id = string_arg(&ctx.args, "server_id");
                let mut list = ctx.deps.term_registry.list(server_id.as_deref());
                list.retain(|term| term.session_id == ctx.deps.workspace_id);
                ToolOutput::json_pretty(&list)
            })
        },
    );
}
