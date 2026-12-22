use std::future::Future;
use std::sync::Arc;
use std::time::{Duration, Instant};

use super::audit::{sanitize_error_text, sanitize_ssh_error};
use super::exec_drain::{
    drain_channel, finalize_output, tail_snippet, DrainOutcome, Drained, PROMPT_IDLE_SECS,
};
use super::prompt_detect::prompt_evidence;
use super::{SshConnection, SshExecResult};

/// stdin 的执行上限，同时也是安全审查的送审上限（见 agent::ssh_review）：
/// 凡执行的内容必须完整送审，不允许「执行一大段、只审开头」的盲区。
pub const MAX_STDIN_CHARS: usize = 32_000;
const TIMEOUT_EXIT_CODE: i32 = 124;
const INTERACTIVE_EXIT_CODE: i32 = -1;
/// 提权口令在输出中的掩码替代文本。
const SECRET_MASK: &str = "[已掩码]";
/// 命令正常结束但协议未带回退出码（极少见）；与交互阻塞的 -1 区分开。
const UNKNOWN_EXIT_CODE: i32 = -2;
/// channel 建立阶段单次请求往返（open/exec/data/eof）的独立预算。这些往返
/// 不在命令 deadline 治理范围内（deadline 只管 drain），半开连接下裸 await
/// 会无限挂起。健康链路往返亚秒级，15s 足够覆盖弱网，且远小于策略层结算上限。
const CHANNEL_SETUP_TIMEOUT_SECS: u64 = 15;

/// setup 预算的中止原因：超时与取消必须分开收口（远端状态语义不同）。
pub(super) enum SetupAbort {
    TimedOut,
    Cancelled,
}

/// 给建立阶段的单次请求往返加统一「超时 + 取消」预算。
pub(super) async fn with_setup_budget<T>(
    future: impl Future<Output = T>,
    cancel: Option<tokio::sync::watch::Receiver<bool>>,
) -> Result<T, SetupAbort> {
    tokio::select! {
        result = tokio::time::timeout(Duration::from_secs(CHANNEL_SETUP_TIMEOUT_SECS), future) => {
            result.map_err(|_| SetupAbort::TimedOut)
        }
        _ = crate::shared::cancel::wait_for_cancel(cancel) => Err(SetupAbort::Cancelled),
    }
}

/// 命令执行失败：message 为用户可读诊断；stale 表示连接已断，
/// 调用方应丢弃缓存连接并重连重试一次；kind 承载错误语义，
/// 由工具边界（ssh_exec）映射为结构化 ToolExecutionError，
/// 不在到达工具边界前扁平化为 String。
#[derive(Debug)]
pub(crate) struct CommandFailure {
    pub(crate) message: String,
    pub(crate) stale: bool,
    pub(crate) kind: CommandFailureKind,
}

/// SSH 命令失败的结构化分类（供工具边界映射 code / retryable / 取消语义）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CommandFailureKind {
    /// 发送前被取消：远端状态确定未改变，归类取消而非可重试错误。
    CancelledNotSent,
    /// 执行请求发出后失败：远端是否已执行未知，禁止自动重跑。
    ExternalStateUnknown,
    /// 其余失败（配置 / 参数校验 / 建链等）。
    Other,
}

impl CommandFailure {
    fn new(prefix: &str, error: russh::Error, connection: &SshConnection) -> Self {
        Self {
            message: sanitize_ssh_error(prefix, error),
            stale: connection.handle.is_closed(),
            kind: CommandFailureKind::Other,
        }
    }

    /// 非命令执行阶段的失败（配置 / 校验 / 建连），message 已含完整诊断。
    pub(crate) fn other(message: String) -> Self {
        Self {
            message,
            stale: false,
            kind: CommandFailureKind::Other,
        }
    }
}

/// `cancel` 由调用方（工具边界，唯一可读 task-local 的层）显式注入；
/// 本层只消费信号，不反向依赖上层 agent 循环。None 表示无取消源：行为与
/// 未取消一致（不会误判为已取消）。
///
/// `elevation` 为 Some(口令) 时以 sudo 提权执行：命令被包装为
/// `sudo -k -S -p '' -- sh -c '<原命令>'`，口令作为 channel stdin 的首行写入。
/// `-k` 清理 sudo 的凭据时间戳缓存，让本条命令重新走一次认证（配合 `-S` 从
/// stdin 读口令）；但它**不能**强制 sudo 读 stdin——NOPASSWD 规则或 root
/// 登录时 sudo 不消费首行，口令会留在流里被被包裹命令的 stdin 读到、可能随
/// stdout 回显，故出口处对口令字面量做统一掩码（`mask_secret_in_outputs`），
/// 确保凭据不进入执行结果 / 审计 / LLM 上下文。`-p ''` 抑制提示符，不会命中
/// 交互检测。口令绝不进入命令串 / 审计。
#[allow(clippy::too_many_arguments)]
pub(super) async fn run_command_on_connection(
    connection: &Arc<SshConnection>,
    server_id: &str,
    session_id: &str,
    command: &str,
    stdin: Option<&str>,
    timeout_secs: u64,
    max_output_bytes: usize,
    started: Instant,
    cancel: Option<tokio::sync::watch::Receiver<bool>>,
    elevation: Option<&str>,
) -> Result<SshExecResult, CommandFailure> {
    if cancel
        .as_ref()
        .is_some_and(|rx| *rx.borrow() || rx.has_changed().is_err())
    {
        return Err(CommandFailure {
            message: "SSH 调用已取消，未发送命令".into(),
            stale: false,
            kind: CommandFailureKind::CancelledNotSent,
        });
    }
    // 提权包装在本地完成：远端只看到包装后的命令，原命令作为 sh -c 的单引号
    // 参数传入（POSIX 转义，杜绝拼串注入）。stdin 首行写入口令。
    let (wire_command, wire_stdin) = match elevation {
        Some(password) => {
            let wrapped = build_sudo_wrapped_command(command);
            let mut input = String::with_capacity(password.len() + 1 + stdin.map_or(0, str::len));
            input.push_str(password);
            input.push('\n');
            if let Some(extra) = stdin {
                input.push_str(extra);
            }
            (wrapped, Some(input))
        }
        None => (command.to_string(), stdin.map(str::to_string)),
    };
    let mut channel = match with_setup_budget(
        connection.handle.channel_open_session(),
        cancel.clone(),
    )
    .await
    {
        Ok(Ok(channel)) => channel,
        Ok(Err(error)) => {
            return Err(CommandFailure::new(
                "创建 SSH channel 失败",
                error,
                connection,
            ));
        }
        Err(SetupAbort::TimedOut) => {
            // 命令尚未发出：连接疑似失效（半开），按 stale 丢弃重连重试一次。
            return Err(CommandFailure {
                    message: format!(
                        "创建 SSH channel 超时（{CHANNEL_SETUP_TIMEOUT_SECS}s 无服务端响应，连接可能已失效），已丢弃缓存连接重连重试"
                    ),
                    stale: true,
                    kind: CommandFailureKind::Other,
                });
        }
        Err(SetupAbort::Cancelled) => {
            return Err(CommandFailure {
                message: "SSH 调用已取消，未发送命令".into(),
                stale: false,
                kind: CommandFailureKind::CancelledNotSent,
            });
        }
    };
    // exec 请求发出后取消：不再写 stdin，直接进 drain 按取消语义收口
    // （cancelled + external_state_unknown，请求可能已到达远端）。
    let mut setup_cancelled = false;
    match with_setup_budget(channel.exec(true, wire_command.as_bytes()), cancel.clone()).await {
        Ok(Ok(())) => {}
        Ok(Err(error)) => {
            return Err(CommandFailure {
                // kind 承载 external_state_unknown 语义；文本保留给模型的行为指引。
                message: format!(
                    "远程执行请求失败，结果未知，禁止自动重跑：{}",
                    sanitize_ssh_error("执行远程命令失败", error)
                ),
                stale: false,
                kind: CommandFailureKind::ExternalStateUnknown,
            });
        }
        Err(SetupAbort::TimedOut) => {
            // 请求已发出但确认未回：远端可能已执行，禁止自动重跑；连接回收。
            return Err(CommandFailure {
                message: format!(
                    "远程执行请求超时（{CHANNEL_SETUP_TIMEOUT_SECS}s 无服务端确认），结果未知，禁止自动重跑；连接疑似失效已回收"
                ),
                stale: false,
                kind: CommandFailureKind::ExternalStateUnknown,
            });
        }
        Err(SetupAbort::Cancelled) => setup_cancelled = true,
    }

    // 写入 stdin（若有）并关闭输入端。写入失败（如命令很快退出、不再读输入）
    // 不判为命令失败，但要把原因带到 stderr，避免无声丢失。
    let mut stdin_write_note = None;
    if !setup_cancelled {
        if let Some(input) = wire_stdin.as_deref().filter(|input| !input.is_empty()) {
            match with_setup_budget(channel.data(input.as_bytes()), cancel.clone()).await {
                Ok(Ok(())) => {}
                Ok(Err(error)) => {
                    stdin_write_note = Some(format!(
                        "\n[写入 stdin 失败（命令可能未读取标准输入）：{}]",
                        sanitize_error_text(&error.to_string())
                    ));
                }
                Err(SetupAbort::TimedOut) => {
                    stdin_write_note = Some(format!(
                        "\n[写入 stdin 超时（{CHANNEL_SETUP_TIMEOUT_SECS}s，远端未消费输入或连接已失效）]"
                    ));
                }
                Err(SetupAbort::Cancelled) => setup_cancelled = true,
            }
        }
        if !setup_cancelled {
            let _ = with_setup_budget(channel.eof(), cancel.clone()).await;
        }
    }

    let deadline = started + Duration::from_secs(timeout_secs);
    let Drained {
        outcome,
        stdout: stdout_raw,
        stderr: stderr_raw,
        stdout_capped,
        stderr_capped,
        exit_status,
        stdout_tail,
        stderr_tail,
        exit_signal,
    } = drain_channel(&mut channel, max_output_bytes, deadline, cancel).await;
    // 只读诊断：终止瞬间尾部是否停在提示符上。硬超时/信号终止也会记录，
    // 这样「尾部像在等交互、但没等到证据窗口」的情况能在审计里复盘。
    let prompt_hint = prompt_evidence(&stdout_tail, &stderr_tail);

    // 通道已排空但未取得退出码、连接已关闭：命令大概率已在远端执行，重试会让
    // 非幂等命令（rm / git push / 数据库写入等）被重复执行。按「退出码未知」返回
    // 已收集的输出，不再触发 stale 重试——重试只保留给命令开始前的建链阶段失败。
    let disconnected_note = (matches!(outcome, DrainOutcome::Completed)
        && exit_status.is_none()
        && connection.handle.is_closed())
    .then(|| {
        format!("\n[SSH server {server_id} 的连接在命令执行期间断开，未取得退出码（按未知处理）]")
    });
    if !matches!(outcome, DrainOutcome::Completed) {
        // 超时 / 交互阻塞正是对端可能无响应的场景，close 要等对端确认，
        // 不加超时会无限期挂住命令任务（前端拿不到结果、连接无法归还池）。
        let _ = tokio::time::timeout(Duration::from_secs(5), channel.close()).await;
    }

    let mut stdout = finalize_output(&stdout_raw, stdout_capped);
    let (exit_code, mut stderr) = match outcome {
        DrainOutcome::Completed => (
            exit_status
                .map(|status| status as i32)
                .unwrap_or(UNKNOWN_EXIT_CODE),
            finalize_output(&stderr_raw, stderr_capped),
        ),
        DrainOutcome::Cancelled => {
            let mut text = finalize_output(&stderr_raw, stderr_capped);
            text.push_str("\n[SSH 调用已取消；channel 已关闭，无法确认远端进程退出，external_state_unknown；禁止自动重跑副作用。]");
            (-3, text)
        }
        DrainOutcome::TimedOut => {
            let mut text = finalize_output(&stderr_raw, stderr_capped);
            text.push_str(&format!(
                "\n[命令超过 {timeout_secs}s 达到硬超时，已中止；静默本身不会提前中止，只有提示符证据才会。远端进程可能仍在运行或已产生部分副作用，重跑前先核实。若是长任务请提高 timeout_secs；若在等待不可见终端提示（如 ssh 主机指纹、passwd），改用 ssh_term_open 打开终端会话；需要喂入内容用 stdin 参数。]"
            ));
            (TIMEOUT_EXIT_CODE, text)
        }
        DrainOutcome::InteractiveBlocked => {
            let mut text = finalize_output(&stderr_raw, stderr_capped);
            let hint = prompt_hint.unwrap_or("未匹配到明显提示符");
            text.push_str(&format!(
                "\n[检测到命令输出停在一个交互提示符上（疑似：{hint}），此后连续 {prompt_idle}s 无输出，判定为等待交互输入并中止。最近输出结尾：{:?}。注意：命令已发出，远端可能已产生部分副作用（含已启动的后台进程），重跑前先核实（ps / ss / ls 等）。请改用非交互形式后重试：sudo→sudo=true 或 NOPASSWD；确认提示→加 -y/--yes；分页器→PAGER=cat、GIT_PAGER=cat；REPL→用 -e/-c 或通过 stdin 参数喂入。该命令必须真实交互（REPL/全屏程序/分步向导）时，可用 ssh_term_open 打开终端会话，配合 ssh_term_send/ssh_term_read 完成交互。长时间静默的命令（sleep、备份、大目录扫描）不会被本检测中止，只受 timeout_secs 硬超时约束。]",
                tail_snippet(&stdout_tail, &stderr_tail),
                prompt_idle = PROMPT_IDLE_SECS
            ));
            (INTERACTIVE_EXIT_CODE, text)
        }
    };
    if let Some(note) = stdin_write_note {
        stderr.push_str(&note);
    }
    if let Some(note) = disconnected_note {
        stderr.push_str(&note);
    }
    if let Some(signal) = exit_signal {
        // 对端报告的是「进程被信号杀死」而不是退出码：不能伪装成正常结束，
        // 也不能当成输出静默（此前 ExitSignal 在 drain 的兜底分支被整体吞掉）。
        stderr.push_str(&format!(
            "\n[远端报告进程被信号终止：{signal}；这不是退出码，按异常结束处理；重跑前先核实远端状态。]"
        ));
    }
    // NOPASSWD / root 场景 sudo 不读 stdin，首行口令可能被被包裹命令读到并随
    // stdout / stderr 回显：出口处对最终输出做口令字面量掩码（含交互检测附录、
    // stdin 写入提示等所有拼接文本），凭据绝不进入结果 / 审计 / LLM 上下文。
    if let Some(password) = elevation.filter(|password| !password.is_empty()) {
        stdout = stdout.replace(password, SECRET_MASK);
        stderr = stderr.replace(password, SECRET_MASK);
    }
    connection.touch();

    Ok(SshExecResult {
        cancelled: matches!(outcome, DrainOutcome::Cancelled),
        external_state_unknown: !matches!(outcome, DrainOutcome::Completed)
            || exit_status.is_none(),
        server_id: server_id.to_string(),
        session_id: session_id.to_string(),
        exit_code,
        stdout,
        stderr,
        duration_ms: started.elapsed().as_millis(),
        truncated: stdout_capped || stderr_capped,
        interactive_blocked: matches!(outcome, DrainOutcome::InteractiveBlocked),
        elevated: elevation.is_some(),
        prompt_hint: prompt_hint.map(str::to_string),
    })
}

/// 构造 sudo 提权包装命令：`sudo -k -S -p '' -- sh -c '<原命令>'`。
/// 远端 shell 展开的最外层只看到固定前缀与一个单引号参数，原命令的一切
/// 元字符（含 `;`、`|`、`$()`、换行）都留在参数内部，不会被提前解释。
/// 单引号转义用 `super::shell_single_quote`（与目录同步共享的注入面关键函数）。
pub(super) fn build_sudo_wrapped_command(command: &str) -> String {
    format!(
        "sudo -k -S -p '' -- sh -c {}",
        super::shell_single_quote(command)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sudo_wrapper_preserves_command_verbatim() {
        // 原命令整体作为 sh -c 的单引号参数，元字符不被外层提前解释。
        let wrapped = build_sudo_wrapped_command("apt-get install -y nginx");
        assert_eq!(
            wrapped,
            "sudo -k -S -p '' -- sh -c 'apt-get install -y nginx'"
        );
    }

    #[test]
    fn sudo_wrapper_escapes_embedded_single_quotes() {
        // 命令含单引号：用 '\'' 转义，关闭-转义-重开，原命令仍逐字保留。
        let wrapped = build_sudo_wrapped_command("echo 'hi' > /tmp/f");
        assert_eq!(
            wrapped,
            "sudo -k -S -p '' -- sh -c 'echo '\\''hi'\\'' > /tmp/f'"
        );
    }

    #[test]
    fn sudo_wrapper_neutralizes_shell_metacharacters() {
        // 分号 / 命令替换 / 换行都原样保留在 sh -c 的单引号参数内部，
        // 不会被外层 shell 提前解释（注入面封闭）。
        let command = "a; rm -rf /\n$(whoami) | tee x";
        let wrapped = build_sudo_wrapped_command(command);
        assert!(wrapped.starts_with("sudo -k -S -p '' -- sh -c '"));
        assert!(wrapped.ends_with('\''));
        // 整条原命令逐字出现在包装内（未被转义或篡改）。
        assert!(wrapped.contains(command));
    }

    #[tokio::test]
    async fn setup_budget_times_out_pending_request() {
        // 根因回归：半开连接下 channel open/exec 的回包永远不来，
        // setup 预算必须把无限挂起收敛为 TimedOut。
        tokio::time::pause();
        let task =
            tokio::spawn(async { with_setup_budget(std::future::pending::<()>(), None).await });
        tokio::time::advance(Duration::from_secs(CHANNEL_SETUP_TIMEOUT_SECS + 1)).await;
        assert!(matches!(task.await.unwrap(), Err(SetupAbort::TimedOut)));
    }

    #[tokio::test]
    async fn setup_budget_aborts_on_cancel_before_deadline() {
        let (tx, rx) = tokio::sync::watch::channel(false);
        tx.send(true).unwrap();
        let result = with_setup_budget(std::future::pending::<()>(), Some(rx)).await;
        assert!(matches!(result, Err(SetupAbort::Cancelled)));
    }

    #[tokio::test]
    async fn setup_budget_passes_through_completed_future() {
        let result = with_setup_budget(async { 7u32 }, None).await;
        assert!(matches!(result, Ok(7)));
    }

    #[test]
    fn shell_single_quote_matches_transport_rule() {
        // 转义语义锚定：命令执行与目录同步共用 `crate::ssh_tool::shell_single_quote`，
        // 本测试钉死 POSIX 单引号转义规则本身。
        assert_eq!(crate::ssh_tool::shell_single_quote("a b"), "'a b'");
        assert_eq!(crate::ssh_tool::shell_single_quote("it's"), "'it'\\''s'");
    }
}
