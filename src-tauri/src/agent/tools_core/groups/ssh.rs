//! SSH 运维业务工具组（`ToolGroup::Ssh`）。
//!
//! 完备保留全部 SSH 相关核心工具，零 rig 依赖，所有命令执行经 `SshSecurityReviewHook` 门禁保护。

use serde_json::json;

use crate::agent::command_history::{self, CommandHistoryStatus};
use crate::agent::ssh_review::command_gate::{authorize_ssh_command, SshCommandGateRequest};
use crate::agent::tool_error::ToolError;
use crate::agent::tools_core::dispatcher::ToolDispatcher;
use crate::agent::tools_core::{BusinessToolSpec, ToolGroup, ToolOutput};
use crate::shared::path::{boolish_arg, string_arg, u64_arg};
use crate::ssh_tool::SshAuditReview;

fn map_ssh_failure(failure: crate::ssh_tool::CommandFailure) -> ToolError {
    use crate::ssh_tool::CommandFailureKind;
    match failure.kind {
        CommandFailureKind::CancelledNotSent => {
            ToolError::cancelled(format!("错误：{}", failure.message))
        }
        _ => ToolError::new(format!("错误：{}", failure.message)),
    }
}

pub(crate) const TMUX_INSTALL_COMMAND: &str = r#"sh -c '
set -eu
exec </dev/null
if command -v tmux >/dev/null 2>&1; then
    tmux -V
    exit 0
fi
if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends tmux
elif command -v dnf >/dev/null 2>&1; then
    dnf -y install tmux
else
    printf "%s\n" "错误：未找到支持的包管理器 apt-get 或 dnf，未执行安装；请自行安装 tmux 后使用 ssh_term_open(tmux=required)。" >&2
    exit 1
fi
tmux -V
'"#;

const TMUX_PREFLIGHT_COMMAND: &str = "command -v tmux >/dev/null 2>&1 && tmux -V";

pub(super) fn register(dispatcher: &mut ToolDispatcher) {
    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_list_servers",
            group: ToolGroup::Ssh,
            description: "列出当前全局配置中可用的 SSH 服务器清单（不含凭据）。",
            input_schema: json!({ "type": "object", "properties": {} }),
        },
        |ctx| {
            Box::pin(async move {
                let servers = ctx
                    .deps
                    .ssh_manager
                    .list_servers_async()
                    .await
                    .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                ToolOutput::json_pretty(&servers)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_exec",
            group: ToolGroup::Ssh,
            description: "在指定 SSH 服务器上执行非交互远程命令（执行前经安全审查门禁；提权或需确认命令受服务器审查配置与会话免审模式约束）。sudo=true 时无需在 command 里写 sudo，也不要提供密码。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "server_id": { "type": "string", "description": "来自 ssh_list_servers 的服务器 ID" },
                    "command": { "type": "string", "description": "要执行的远端非交互 shell 命令" },
                    "intent": { "type": "string", "description": "本次命令的目的/意图说明，供安全审查结合上下文判断（如只读测试、需要提权的原因）" },
                    "stdin": { "type": "string", "description": "可选标准输入（会连同命令一并送审，上限 32000 字符）" },
                    "sudo": { "type": "boolean", "default": false, "description": "是否以 sudo 提权执行（后端用已配置凭据应答口令，不要把 sudo 或密码写进 command）" },
                    "timeout_secs": { "type": "integer", "minimum": 1, "maximum": crate::ssh_tool::MAX_COMMAND_TIMEOUT_SECS }
                },
                "required": ["server_id", "command"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let server_id = string_arg(&ctx.args, "server_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 server_id"))?;
                let command = string_arg(&ctx.args, "command")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 command"))?;
                let stdin = string_arg(&ctx.args, "stdin");
                let elevate = boolish_arg(&ctx.args, "sudo").unwrap_or(false);
                let timeout_secs = u64_arg(&ctx.args, "timeout_secs")
                    .map(|v| v.clamp(1, crate::ssh_tool::MAX_COMMAND_TIMEOUT_SECS));
                let history_server = server_id.clone();
                let history_command = command.clone();

                let output = ctx
                    .deps
                    .ssh_manager
                    .execute(
                        ctx.deps.session_root.clone(),
                        ctx.deps.workspace_id.clone(),
                        String::new(),
                        server_id,
                        ctx.deps.workspace_id.clone(),
                        command,
                        stdin,
                        timeout_secs,
                        None,
                        ctx.ssh_review,
                        elevate,
                    )
                    .await
                    .map_err(map_ssh_failure)?;
                command_history::record(
                    &ctx.deps.workspace_id,
                    "ssh_exec",
                    &history_server,
                    &history_command,
                    CommandHistoryStatus::Executed,
                    &format!("exit={} truncated={}", output.exit_code, output.truncated),
                );
                ToolOutput::json_pretty(&output)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_tmux_install",
            group: ToolGroup::Ssh,
            description: "检测或安装远端 tmux：已安装时仅做只读版本预检并直接返回版本（无需安装审查）；未安装时才对真实安装脚本执行安全审查并用 apt-get/dnf 非交互安装（不执行 apt-get update）。需要提权时 sudo=true（默认 false），超时默认 300 秒。",
            input_schema: json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "server_id": { "type": "string", "description": "来自 ssh_list_servers 的服务器 ID" },
                    "sudo": { "type": "boolean", "default": false, "description": "未安装而需要安装时是否 sudo 提权（默认 false）" },
                    "timeout_secs": { "type": "integer", "minimum": 1, "maximum": 300, "default": 300 }
                },
                "required": ["server_id"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let server_id = string_arg(&ctx.args, "server_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 server_id"))?;
                let elevate = boolish_arg(&ctx.args, "sudo").unwrap_or(false);
                let timeout_secs =
                    u64_arg(&ctx.args, "timeout_secs").unwrap_or(300).clamp(1, 300);

                let preflight = ctx
                    .deps
                    .ssh_manager
                    .execute(
                        ctx.deps.session_root.clone(),
                        ctx.deps.workspace_id.clone(),
                        String::new(),
                        server_id.clone(),
                        ctx.deps.workspace_id.clone(),
                        TMUX_PREFLIGHT_COMMAND.to_string(),
                        None,
                        Some(30),
                        None,
                        Some(SshAuditReview {
                            allowed: true,
                            user_approved: false,
                            reason: "tmux 存在性只读预检（固定模板命令，不提权）".to_string(),
                        }),
                        false,
                    )
                    .await
                    .map_err(map_ssh_failure)?;

                if preflight.exit_code == 0 && !preflight.external_state_unknown {
                    let version = preflight.stdout.trim().to_string();
                    command_history::record(
                        &ctx.deps.workspace_id,
                        "ssh_tmux_install",
                        &server_id,
                        TMUX_PREFLIGHT_COMMAND,
                        CommandHistoryStatus::Executed,
                        "exit=0 已安装，跳过安装脚本与安装审查",
                    );
                    return ToolOutput::json_pretty(&json!({
                        "alreadyInstalled": true,
                        "installed": true,
                        "version": version,
                        "exitCode": 0,
                        "message": format!("远端已安装 {version}，仅完成只读检测，未执行安装操作"),
                    }));
                }

                let review = authorize_ssh_command(SshCommandGateRequest {
                    manager: &ctx.deps.ssh_manager,
                    workspace: &ctx.deps.session_root,
                    workspace_id: &ctx.deps.workspace_id,
                    session_title: "",
                    server_id: &server_id,
                    session_id: &ctx.deps.workspace_id,
                    tool_name: "ssh_tmux_install",
                    command: TMUX_INSTALL_COMMAND,
                    stdin: None,
                    elevate,
                    args: &ctx.args,
                    screen_context: None,
                    review_context: &ctx.deps.review_context,
                    cancel_rx: None,
                })
                .await?;

                let output = ctx
                    .deps
                    .ssh_manager
                    .execute(
                        ctx.deps.session_root.clone(),
                        ctx.deps.workspace_id.clone(),
                        String::new(),
                        server_id.clone(),
                        ctx.deps.workspace_id.clone(),
                        TMUX_INSTALL_COMMAND.to_string(),
                        None,
                        Some(timeout_secs),
                        None,
                        review,
                        elevate,
                    )
                    .await
                    .map_err(map_ssh_failure)?;
                command_history::record(
                    &ctx.deps.workspace_id,
                    "ssh_tmux_install",
                    &server_id,
                    TMUX_INSTALL_COMMAND,
                    CommandHistoryStatus::Executed,
                    &format!("exit={} 安装脚本执行完成", output.exit_code),
                );
                ToolOutput::json_pretty(&output)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "sync_directory",
            group: ToolGroup::Ssh,
            description: "通过 rsync/OpenSSH 将本地授权目录同步到远端服务器绝对 POSIX 路径（执行前经安全审查并落 SSH 审计）。",
            input_schema: json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "ssh_profile": { "type": "string", "description": "SSH 服务器 ID" },
                    "source": { "type": "string", "description": "本地源目录（须在授权工作区内）" },
                    "destination": { "type": "string", "description": "远端绝对 POSIX 目标路径" },
                    "delete": { "type": "boolean", "default": false },
                    "dry_run": { "type": "boolean", "default": false }
                },
                "required": ["ssh_profile", "source", "destination"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                crate::agent::tools_core::sync_tool::run(&ctx.deps, &ctx.args, ctx.ssh_review).await
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_memo_get",
            group: ToolGroup::Ssh,
            description: "读取指定 SSH 服务器的运维备忘录。",
            input_schema: json!({
                "type": "object",
                "properties": { "server_id": { "type": "string" } },
                "required": ["server_id"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let server_id = string_arg(&ctx.args, "server_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 server_id"))?;
                let memo = tokio::task::spawn_blocking(move || {
                    crate::ssh_tool::memo::read_memo(&server_id)
                })
                .await
                .map_err(|e| ToolError::new(format!("错误：读取备忘录任务失败：{e}")))?
                .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                ToolOutput::json_pretty(&memo)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_memo_save",
            group: ToolGroup::Ssh,
            description: "覆盖保存指定 SSH 服务器的完整运维备忘录。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "server_id": { "type": "string" },
                    "content": { "type": "string" }
                },
                "required": ["server_id", "content"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let server_id = string_arg(&ctx.args, "server_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 server_id"))?;
                let content = string_arg(&ctx.args, "content")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 content"))?;
                let saved = tokio::task::spawn_blocking(move || {
                    crate::ssh_tool::memo::save_memo_full(&server_id, &content)
                })
                .await
                .map_err(|e| ToolError::new(format!("错误：写入备忘录任务失败：{e}")))?
                .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                ToolOutput::json_pretty(&saved)
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_memo_upsert_section",
            group: ToolGroup::Ssh,
            description: "新增或更新 SSH 运维备忘录中的指定章节。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "server_id": { "type": "string" },
                    "title": { "type": "string" },
                    "body": { "type": "string" }
                },
                "required": ["server_id", "title", "body"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let server_id = string_arg(&ctx.args, "server_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 server_id"))?;
                let title = string_arg(&ctx.args, "title")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 title"))?;
                let body = string_arg(&ctx.args, "body")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 body"))?;
                let result = tokio::task::spawn_blocking(move || {
                    crate::ssh_tool::memo::upsert_section(&server_id, &title, &body)
                })
                .await
                .map_err(|e| ToolError::new(format!("错误：更新备忘录章节任务失败：{e}")))?
                .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                ToolOutput::json_pretty(&json!({
                    "replaced": result.replaced,
                    "total_chars": result.total_chars,
                    "sections": result.sections,
                }))
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_memo_replace_in_section",
            group: ToolGroup::Ssh,
            description: "在 SSH 运维备忘录指定章节内精确替换文本。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "server_id": { "type": "string" },
                    "title": { "type": "string" },
                    "old_text": { "type": "string" },
                    "new_text": { "type": "string" }
                },
                "required": ["server_id", "title", "old_text", "new_text"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let server_id = string_arg(&ctx.args, "server_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 server_id"))?;
                let title = string_arg(&ctx.args, "title")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 title"))?;
                let old_text = string_arg(&ctx.args, "old_text")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 old_text"))?;
                let new_text = string_arg(&ctx.args, "new_text")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 new_text"))?;
                let result = tokio::task::spawn_blocking(move || {
                    crate::ssh_tool::memo::replace_in_section(
                        &server_id, &title, &old_text, &new_text,
                    )
                })
                .await
                .map_err(|e| ToolError::new(format!("错误：替换备忘录内容任务失败：{e}")))?
                .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                ToolOutput::json_pretty(&json!({
                    "replaced": result.replaced,
                    "total_chars": result.total_chars,
                    "sections": result.sections,
                }))
            })
        },
    );

    dispatcher.register_tool(
        BusinessToolSpec {
            name: "ssh_memo_remove_section",
            group: ToolGroup::Ssh,
            description: "删除 SSH 运维备忘录中的指定章节。",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "server_id": { "type": "string" },
                    "title": { "type": "string" }
                },
                "required": ["server_id", "title"]
            }),
        },
        |ctx| {
            Box::pin(async move {
                let server_id = string_arg(&ctx.args, "server_id")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 server_id"))?;
                let title = string_arg(&ctx.args, "title")
                    .ok_or_else(|| ToolError::new("错误：缺少必填参数 title"))?;
                let removed = tokio::task::spawn_blocking(move || {
                    crate::ssh_tool::memo::remove_section(&server_id, &title)
                })
                .await
                .map_err(|e| ToolError::new(format!("错误：删除备忘录章节任务失败：{e}")))?
                .map_err(|e| ToolError::new(format!("错误：{e}")))?;
                ToolOutput::json_pretty(&json!({ "removed": removed }))
            })
        },
    );
}
