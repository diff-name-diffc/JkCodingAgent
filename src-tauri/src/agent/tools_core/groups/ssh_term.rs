//! SSH 交互终端业务工具组（`ToolGroup::SshTerm`）。
//!
//! 完备保留 6 个交互终端工具，全部直连 `ssh_tool::term::TermSessionRegistry`。

use serde_json::json;

use crate::agent::tool_error::ToolError;
use crate::agent::tools_core::dispatcher::ToolDispatcher;
use crate::agent::tools_core::{BusinessToolSpec, ToolGroup, ToolOutput};
use crate::shared::path::{boolish_arg, string_arg, u64_arg, usize_arg};
use crate::ssh_tool::term::{
    TermError, TermOpenParams, TermReadOptions, TmuxPreference, DEFAULT_COLS, DEFAULT_ROWS,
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
                    "command": { "type": "string", "description": "可选启动交互命令" },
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
                let payload = ctx
                    .deps
                    .term_registry
                    .open(
                        &ctx.deps.ssh_manager,
                        TermOpenParams {
                            server_id,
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
                    "wait_ms": { "type": "integer", "minimum": 0, "maximum": 60000, "default": 0 },
                    "wait_for": { "type": "string" },
                    "include_ansi": { "type": "boolean", "default": false }
                },
                "required": ["term_id"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let term_id = string_arg(&ctx.args, "term_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 term_id"))?;
                let options = TermReadOptions {
                    wait_ms: u64_arg(&ctx.args, "wait_ms").unwrap_or(0).min(60_000),
                    wait_for: string_arg(&ctx.args, "wait_for"),
                    include_ansi: boolish_arg(&ctx.args, "include_ansi").unwrap_or(false),
                    history: None,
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
                    "text": { "type": "string" },
                    "require_paste": { "type": "boolean", "default": false }
                },
                "required": ["term_id", "text"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let term_id = string_arg(&ctx.args, "term_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 term_id"))?;
                let text = string_arg(&ctx.args, "text")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 text"))?;
                let require_paste = boolish_arg(&ctx.args, "require_paste").unwrap_or(false);
                ctx.deps
                    .term_registry
                    .send_checked(&term_id, &text, require_paste)
                    .await
                    .map_err(map_term_err)?;
                ToolOutput::json_pretty(&json!({ "ok": true, "term_id": term_id }))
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
                let term_id = string_arg(&ctx.args, "term_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 term_id"))?;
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
                let term_id = string_arg(&ctx.args, "term_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 term_id"))?;
                let kill_tmux = boolish_arg(&ctx.args, "kill_tmux").unwrap_or(false);
                let payload = ctx
                    .deps
                    .term_registry
                    .close(&term_id, kill_tmux)
                    .await
                    .map_err(map_term_err)?;
                ToolOutput::json_pretty(&payload)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_term_list",
            group: ToolGroup::SshTerm,
            description: "列出当前活跃的 SSH 交互终端会话。",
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
                let list = ctx.deps.term_registry.list(server_id.as_deref());
                ToolOutput::json_pretty(&list)
            })
        },
    );
}
