//! SSH 工具组：`ssh_list_servers` / `ssh_exec` / `ssh_tmux_install`。
//! 迁移自旧自实现工具层（已随迁移删除）；连接池复用 `crate::ssh_tool::SshSessionManager`。

use serde_json::{json, Value};

use super::super::common::{
    string_arg, u64_arg, with_compression_parameters, COMMAND_FORCE_COMPRESS_AFTER_CHARS,
};
use crate::agent::command_history::{self, CommandHistoryStatus};
use crate::agent::db::DispatcherDb;
use crate::ssh_tool::{CommandFailure, CommandFailureKind, SshSessionManager};
use rig::tool::{PortableDynamicTool, ToolExecutionError, ToolOutput};
use std::path::PathBuf;

mod install_tmux;
mod list;

#[cfg(test)]
mod tests;

pub(super) fn ssh_tools(
    manager: SshSessionManager,
    workspace: PathBuf,
    workspace_id: String,
    db: DispatcherDb,
    review_context: crate::agent::rig_ext::review::RigReviewContext,
    app_handle: Option<tauri::AppHandle>,
) -> Vec<PortableDynamicTool> {
    let ssh_exec = ssh_exec_tool(
        manager.clone(),
        workspace,
        workspace_id,
        db,
        review_context,
        app_handle,
    );
    vec![
        list::ssh_list_servers_tool(manager),
        install_tmux::ssh_tmux_install_tool(ssh_exec.clone()),
        ssh_exec,
    ]
}

/// SSH 命令执行工具。
///
/// 并发语义：同一 `server_id + session_id` 的并发调用复用同一条 SSH 连接，
/// 并发命令各走独立 channel（协议级隔离，输出不交错）；跨 session_id 的调用互不阻塞。
fn ssh_exec_tool(
    manager: SshSessionManager,
    workspace: PathBuf,
    workspace_id: String,
    db: DispatcherDb,
    review_context: crate::agent::rig_ext::review::RigReviewContext,
    app_handle: Option<tauri::AppHandle>,
) -> PortableDynamicTool {
    let parameters = with_compression_parameters(
        json!({
            "type": "object",
            "properties": {
                "server_id": {
                    "type": "string",
                    "description": "ssh_list_servers 返回的服务器 id"
                },
                "session_id": {
                    "type": "string",
                    "description": "会话 id。相同 server_id + session_id 会复用 SSH 连接；建议使用当前任务或排障主题的稳定短 id"
                },
                "command": {
                    "type": "string",
                    "description": "要在远程服务器执行的非交互式 shell 命令。禁止依赖交互输入（密码提示、y/n 确认、分页器、REPL）：输出停在这类提示符上超过 8 秒会被检测并中止。长时间无输出本身不会被中止。"
                },
                "sudo": {
                    "type": "boolean",
                    "description": "设为 true 时以 sudo 提权执行 command（后端自动用配置的服务器登录密码应答 sudo 口令提示，无需在 command 里写 sudo，也不要提供任何密码）。仅在需要 root 权限时使用；提权命令同样要经过安全审查，且被拦截时会请用户人工确认。注意：NOPASSWD 或 root 登录场景下注入的口令可能进入被包裹命令的 stdin，若命令会读取 stdin 请谨慎。"
                },
                "stdin": {
                    "type": "string",
                    "description": "可选。命令启动后写入其标准输入的内容，随后关闭输入端，上限 32000 字符（与安全审查送审上限一致，超出会被拒绝执行）。用于 here-doc / 管道喂入场景（如向读取 stdin 的程序提供内容）。stdin 内容会随命令一起提交安全审查，禁止用 stdin 携带未审查的破坏性内容。不可用于回应交互式密码/确认提示——这类场景请改写为非交互命令。"
                },
                "timeout_secs": {
                    "type": "integer",
                    "description": "本次命令的硬超时时间，单位秒，默认使用服务器配置（缺省 120s），上限见后端 MAX_COMMAND_TIMEOUT_SECS（600）。只有到点才会中止；命令长时间没有任何输出**不会**被提前中止。预计会安静较久的命令（sleep 等待服务就绪、备份、大目录扫描、慢查询）请显式给足该值。",
                    "minimum": 1,
                    "maximum": crate::ssh_tool::MAX_COMMAND_TIMEOUT_SECS
                }
            },
            "required": ["server_id", "session_id", "command"]
        }),
        false,
        COMMAND_FORCE_COMPRESS_AFTER_CHARS,
        "默认直接返回原始输出：8000 字符内全量内联；超出时先对单行超 500 字符的内容做行级截断（保留行首并标记），仍超限再整体截断并明确标记，完整原文保留在工具产物（仅供界面查看，无法经工具再读）。报错原文、状态值、配置片段等需要逐字核对的内容应保持 compress=false。仅当预期输出很大（全量日志、大目录清单等）且只需确认特定信息时才设 compress=true，并在 compress_intent 中写明要确认什么。",
    );
    PortableDynamicTool::new(
        "ssh_exec",
        "在指定 SSH server 上执行单个非交互式命令，返回 stdout/stderr/退出码。复用 session_id 对应的 SSH 连接，但每次调用是一次独立命令（不保留 cd、环境变量等 shell 状态）。\n\
需要 root 权限时设 sudo=true：后端会用配置的服务器登录密码通过 sudo 提权执行 command，你无需（也不要）在 command 中写 sudo，更不要提供密码。提权命令与普通命令一样经过安全审查；审查不通过时会请用户人工确认后再决定是否执行。sudo 失败（密码错误、账号无免密/无权、服务器要求 tty 等）时会把远端报错原样返回给你。\n\
重要约束与判定口径：命令必须是非交互式的——不得弹出密码、y/n 确认、分页器或进入 REPL。中止只有三种：① 命令结束并拿到退出码；② 到达 timeout_secs 硬超时；③ 输出**停在一个交互提示符上**（末尾出现 Password: / [y/n] / Are you sure? / Press any key 等）且此后连续 8 秒没有任何输出。长时间无输出本身（sleep、备份、大目录扫描、慢查询）不会被中止——除非命中上述提示符，所以不必为了「骗过超时」而加 echo/进度条。调用会同步等待命令结束或到达 timeout_secs；同一轮声明的多个独立工具可并行执行，不要重复提交同一条命令。启动常驻后台进程时把输出重定向到日志（如 `setsid nohup <cmd> >/var/log/x.log 2>&1 &`），再用单独的短命令核对（ps / ss / tail 日志），不要在同一次调用里长时间 sleep 等它就绪。若返回 interactive_blocked（命令已发出、可能已产生部分副作用），先核实远端状态再决定是否重跑。改用非交互等价形式：需提权用 sudo=true；包管理/删除加 -y/--yes；分页器设 PAGER=cat、GIT_PAGER=cat；mysql/psql 用 -e/-c；需要向命令喂内容时用 stdin 参数（here-doc），不要指望终端回应交互提示。",
        parameters,
        move |args| {
            let manager = manager.clone();
            let workspace = workspace.clone();
            let workspace_id = workspace_id.clone();
            let db = db.clone();
            let review_context = review_context.clone();
            let app_handle = app_handle.clone();
            // 取消信号在本层（唯一处于 agent 循环 task-local 作用域的边界）读取
            // 一次后向下显式传递；无 task-local（如脱离循环的调用）时为 None，
            // 传输层按「无取消源」处理，不误判为已取消。
            let cancel_rx =
                crate::agent::rig_ext::r#loop::invocation::ToolInvocationContext::current()
                    .map(|context| context.cancel_rx);
            Box::pin(async move {
                ssh_exec_text(
                    &args,
                    manager,
                    workspace,
                    workspace_id,
                    db,
                    cancel_rx,
                    review_context,
                    app_handle,
                )
                .await
                .map(ToolOutput::text)
            })
        },
    )
}

#[allow(clippy::too_many_arguments)]
async fn ssh_exec_text(
    args: &Value,
    manager: SshSessionManager,
    workspace: PathBuf,
    workspace_id: String,
    db: DispatcherDb,
    cancel_rx: Option<tokio::sync::watch::Receiver<bool>>,
    review_context: crate::agent::rig_ext::review::RigReviewContext,
    app_handle: Option<tauri::AppHandle>,
) -> Result<String, ToolExecutionError> {
    let Some(server_id) = string_arg(args, "server_id") else {
        return Err(ToolExecutionError::invalid_args(
            "错误：缺少必填参数 server_id；请先调用 ssh_list_servers。".to_string(),
        ));
    };
    let Some(session_id) = string_arg(args, "session_id") else {
        return Err(ToolExecutionError::invalid_args(
            "错误：缺少必填参数 session_id。".to_string(),
        ));
    };
    let Some(command) = string_arg(args, "command") else {
        return Err(ToolExecutionError::invalid_args(
            "错误：缺少必填参数 command。".to_string(),
        ));
    };
    let stdin = string_arg(args, "stdin");
    let elevate = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);

    // 审计元数据需要会话标题（审查阻断记录与执行记录共用）。读取失败仅降级
    // 审计展示（标题留空），仅留日志，不应中止命令执行（对齐 sync_directory）。
    let session_title = db
        .get_session_title_async(&workspace_id)
        .await
        .unwrap_or_else(|error| {
            eprintln!("[ssh-tool] 读取会话标题失败，审计记录标题留空：{error}");
            String::new()
        });

    let review_outcome = crate::agent::ssh_review::command_gate::authorize_ssh_command(
        crate::agent::ssh_review::command_gate::SshCommandGateRequest {
            manager: &manager,
            workspace: &workspace,
            workspace_id: &workspace_id,
            session_title: &session_title,
            server_id: &server_id,
            session_id: &session_id,
            tool_name: "ssh_exec",
            command: &command,
            stdin: stdin.clone(),
            elevate,
            args,
            review_context: &review_context,
            app_handle,
            cancel_rx: cancel_rx.clone(),
        },
    )
    .await?;

    // 台账登记需要命令与目标标识，而下方 execute 会按值消费它们，先克隆留存。
    let history_server_id = server_id.clone();
    let history_command = command.clone();
    match crate::agent::rig_ext::r#loop::invocation::with_execution_guard(manager.execute(
        workspace,
        workspace_id.clone(),
        session_title,
        server_id,
        session_id,
        command,
        stdin,
        u64_arg(args, "timeout_secs"),
        cancel_rx,
        review_outcome,
        elevate,
    ))
    .await?
    {
        Ok(result) => {
            let rendered = serde_json::to_string_pretty(&result).map_err(|error| {
                ToolExecutionError::other(format!("错误：序列化 SSH 执行结果失败：{error}"))
            })?;
            command_history::record(
                &workspace_id,
                "ssh_exec",
                &history_server_id,
                &history_command,
                CommandHistoryStatus::Executed,
                if elevate {
                    format!("(sudo) {rendered}")
                } else {
                    rendered.clone()
                }
                .as_str(),
            );
            classify_ssh_result(&result, rendered)
        }
        Err(failure) => Err(map_command_failure(failure)),
    }
}

// manager.execute 的 Err 携带结构化 kind，按语义映射：
// - 发送前取消 → cancelled（远端状态确定未改变，台账记取消而非可恢复错误）；
// - 执行请求失败 → external_state_unknown + 禁止自动重跑（app_policy 按 code 匹配）；
// - 其余（配置 / 校验 / 建链）→ 普通执行失败。
fn map_command_failure(failure: CommandFailure) -> ToolExecutionError {
    match failure.kind {
        CommandFailureKind::CancelledNotSent => {
            ToolExecutionError::cancelled(format!("错误：{}", failure.message))
        }
        CommandFailureKind::ExternalStateUnknown => {
            ToolExecutionError::other(format!("错误：SSH 命令执行失败：{}", failure.message))
                .with_code("external_state_unknown")
                .with_retryable(false)
        }
        CommandFailureKind::Other => {
            ToolExecutionError::other(format!("错误：SSH 命令执行失败：{}", failure.message))
        }
    }
}

// 输出捕获完成不等于命令成功；完整 JSON（包括退出码）仍进入产物。
fn classify_ssh_result(
    result: &crate::ssh_tool::SshExecResult,
    rendered: String,
) -> Result<String, ToolExecutionError> {
    if result.cancelled {
        Err(ToolExecutionError::cancelled(rendered)
            .with_code("external_state_unknown")
            .with_retryable(false))
    } else if result.interactive_blocked {
        // 输出停在交互提示符上被中止（command_exec 会同时置
        // external_state_unknown=true，必须先于此分支判断）。
        //
        // 独立错误码 + 不可重试：命令已经发出，远端可能已产生部分副作用
        // （`setsid nohup ... &` 这类启动器在 channel 关闭后几乎必然继续运行），
        // 归入可重试的 command_failed 会诱导模型原样重跑，造成重复进程与
        // 重复副作用。改写为非交互形式属于「换一条命令」，不是重试同一次调用。
        Err(ToolExecutionError::other(rendered)
            .with_code("interactive_blocked")
            .with_retryable(false))
    } else if result.external_state_unknown {
        Err(ToolExecutionError::other(rendered)
            .with_code("external_state_unknown")
            .with_retryable(false))
    } else if result.exit_code != 0 {
        Err(ToolExecutionError::other(rendered).with_code("command_failed"))
    } else {
        Ok(rendered)
    }
}
