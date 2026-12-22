//! exec 通道的读取与中止判定：把 channel 的 stdout/stderr 排干，只在
//! **提示符证据**上中止，静默只到硬超时才收口。
//!
//! 判定口径（与 `prompt_detect`、读屏的 `term/interaction.rs` 一致）：
//! 1. 通道在命令启动后即写入 stdin 并 `eof()`，读 stdin 的程序不会无限阻塞，
//!    所以「静默」不是「等待输入」的证据；
//! 2. 纯静默由调用方 `timeout_secs` 硬超时治理——曾按 `timeout_secs/4`
//!    （8..60s）把静默判成交互阻塞，会把 `setsid nohup ... & sleep 25`
//!    这类正常命令误杀；
//! 3. 只有「输出停在提示符上且此后连续 `PROMPT_IDLE_SECS` 秒无输出」才中止。

use std::time::{Duration, Instant};

use russh::client::Msg as ClientMsg;
use russh::{Channel, ChannelMsg};

use super::prompt_detect::prompt_evidence;

/// 提示符证据的停留窗口（秒）：停在提示符上这么久仍无输出才判定等待输入。
pub(super) const PROMPT_IDLE_SECS: u64 = 8;
/// 已拿到退出码/EOF 后，等待对端补发另一半的宽限秒数。
const EXIT_STATUS_GRACE_SECS: u64 = 3;

/// 静默阈值：只剩证据档的停留时间（`PROMPT_IDLE_SECS`），不再随 timeout_secs 缩放。
fn prompt_idle_budget() -> Duration {
    Duration::from_secs(PROMPT_IDLE_SECS)
}

/// drain 的产出：主缓冲（受 max_output_bytes 限制）、尾部滚动窗口、
/// 退出码与提示符证据快照。
///
/// 尾部窗口独立于主缓冲：主缓冲被截断时保留的是**前缀**，若用主缓冲做证据
/// 扫描，看到的其实是输出的中段而不是末尾（证据会永久冻结在旧位置）。
pub(super) struct Drained {
    pub(super) outcome: DrainOutcome,
    pub(super) stdout: Vec<u8>,
    pub(super) stderr: Vec<u8>,
    pub(super) stdout_capped: bool,
    pub(super) stderr_capped: bool,
    pub(super) exit_status: Option<u32>,
    pub(super) stdout_tail: Vec<u8>,
    pub(super) stderr_tail: Vec<u8>,
    pub(super) exit_signal: Option<String>,
}

/// 尾部滚动窗口字节数：只保留真实末尾（证据扫描与摘要都用它）。
const TAIL_KEEP_BYTES: usize = 4 * 1024;

/// 循环停止判据（纯函数：优先级与边界全部可单测）。
///
/// 优先级：已收全（EOF + 退出码）→ 硬超时 → EOF/退出码后的宽限 →
/// 提示符证据。**静默时长本身绝不产生中止**——只有 `prompt_hit` 参与。
fn stop_reason(
    deadline_reached: bool,
    eof_seen: bool,
    exit_status_seen: bool,
    idle_for: Duration,
    prompt_hit: bool,
) -> Option<DrainOutcome> {
    if eof_seen && exit_status_seen {
        return Some(DrainOutcome::Completed);
    }
    if deadline_reached {
        return Some(DrainOutcome::TimedOut);
    }
    // EOF 之后不再期待输出：给对端补发 ExitStatus 留宽限期，超时按「退出码
    // 未知」收口（调用方补 disconnected_note）。这里曾落入静默档，把「通道
    // 正常 EOF、只是没带退出码」误判成交互阻塞。
    let grace = Duration::from_secs(EXIT_STATUS_GRACE_SECS);
    if (eof_seen || exit_status_seen) && idle_for >= grace {
        return Some(DrainOutcome::Completed);
    }
    // 交互阻塞的唯一判据：输出停在提示符上（`prompt_detect`）且此后连续
    // PROMPT_IDLE_SECS 无输出。
    if prompt_hit && idle_for >= prompt_idle_budget() {
        return Some(DrainOutcome::InteractiveBlocked);
    }
    None
}

/// 读取 channel 的 stdout 与 stderr 直至结束 / 硬超时 / 疑似交互阻塞。
pub(super) async fn drain_channel(
    channel: &mut Channel<ClientMsg>,
    max_output_bytes: usize,
    deadline: Instant,
    cancel: Option<tokio::sync::watch::Receiver<bool>>,
) -> Drained {
    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut stdout_tail = Vec::new();
    let mut stderr_tail = Vec::new();
    let mut stdout_capped = false;
    let mut stderr_capped = false;
    let mut exit_status = None;
    let mut exit_signal = None;
    let mut eof_seen = false;
    let mut last_data_at = Instant::now();
    let prompt_budget = prompt_idle_budget();

    let outcome = loop {
        let now = Instant::now();
        let idle_for = now.duration_since(last_data_at);
        let prompt_hit = prompt_evidence(&stdout_tail, &stderr_tail).is_some();
        if let Some(stop) = stop_reason(
            now >= deadline,
            eof_seen,
            exit_status.is_some(),
            idle_for,
            prompt_hit,
        ) {
            break stop;
        }
        // 以证据窗口为等待步长：新数据会立刻唤醒并重置静默计时，
        // 没有数据时也只需每个窗口复核一次证据。
        let wait_for = prompt_budget.min(deadline.saturating_duration_since(now));
        let next = tokio::select! {
            message = tokio::time::timeout(wait_for, channel.wait()) => message,
            _ = crate::shared::cancel::wait_for_cancel(cancel.clone()) => {
                break DrainOutcome::Cancelled
            }
        };
        match next {
            Ok(Some(ChannelMsg::Data { data })) => {
                append_limited(&mut stdout, &data, max_output_bytes, &mut stdout_capped);
                push_tail(&mut stdout_tail, &data);
                last_data_at = Instant::now();
            }
            Ok(Some(ChannelMsg::ExtendedData { data, ext })) => {
                if ext == 1 {
                    append_limited(&mut stderr, &data, max_output_bytes, &mut stderr_capped);
                }
                // 非 1 的扩展流不进 stderr 正文，但它确实是「有输出」，
                // 也要进尾部窗口，否则证据窗口会看到过时的末段。
                push_tail(&mut stderr_tail, &data);
                last_data_at = Instant::now();
            }
            Ok(Some(ChannelMsg::ExitStatus {
                exit_status: status,
            })) => exit_status = Some(status),
            Ok(Some(ChannelMsg::ExitSignal { signal_name, .. })) => {
                exit_signal = Some(format!("{signal_name:?}"));
            }
            Ok(Some(ChannelMsg::Eof)) => eof_seen = true,
            Ok(Some(ChannelMsg::Close)) | Ok(None) => break DrainOutcome::Completed,
            Ok(Some(_)) | Err(_) => {}
        }
    };

    Drained {
        outcome,
        stdout,
        stderr,
        stdout_capped,
        stderr_capped,
        exit_status,
        stdout_tail,
        stderr_tail,
        exit_signal,
    }
}

/// 维护尾部滚动窗口：只保留最近 `TAIL_KEEP_BYTES` 字节。
fn push_tail(tail: &mut Vec<u8>, data: &[u8]) {
    tail.extend_from_slice(data);
    if tail.len() > TAIL_KEEP_BYTES {
        tail.drain(..tail.len() - TAIL_KEEP_BYTES);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum DrainOutcome {
    Cancelled,
    Completed,
    InteractiveBlocked,
    TimedOut,
}

fn append_limited(out: &mut Vec<u8>, data: &[u8], max_bytes: usize, capped: &mut bool) {
    let remaining = max_bytes.saturating_sub(out.len());
    if remaining == 0 {
        if !data.is_empty() {
            *capped = true;
        }
        return;
    }
    let take = data.len().min(remaining);
    out.extend_from_slice(&data[..take]);
    if take < data.len() {
        *capped = true;
    }
}

pub(super) fn finalize_output(buf: &[u8], capped: bool) -> String {
    let mut text = String::from_utf8_lossy(buf).into_owned();
    if capped {
        text.push_str("\n[输出已截断]");
    }
    text
}

pub(super) fn tail_snippet(stdout: &[u8], stderr: &[u8]) -> String {
    let mut combined = String::from_utf8_lossy(stdout).into_owned();
    combined.push_str(&String::from_utf8_lossy(stderr));
    let from = combined
        .char_indices()
        .rev()
        .nth(200)
        .map(|(index, _)| index)
        .unwrap_or(0);
    combined[from..].trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn idle(secs: f64) -> Duration {
        Duration::from_secs_f64(secs)
    }

    #[test]
    fn silence_alone_never_stops_the_drain() {
        // 根因回归：静默绝不再产生中止，只有提示符证据才产生。
        // 600s 静默 = 此前任何 timeout_secs 下的「必然被杀」场景。
        assert_eq!(stop_reason(false, false, false, idle(600.0), false), None);
        assert_eq!(stop_reason(false, false, false, idle(8.0), false), None);
    }

    #[test]
    fn prompt_evidence_stops_only_after_the_full_dwell() {
        assert_eq!(
            stop_reason(false, false, false, idle(7.9), true),
            None,
            "证据刚出现时仍可能是正常输出"
        );
        assert_eq!(
            stop_reason(false, false, false, idle(8.0), true),
            Some(DrainOutcome::InteractiveBlocked)
        );
    }

    #[test]
    fn eof_without_exit_status_completes_instead_of_looking_interactive() {
        // 通道正常 EOF 只是没带退出码：宽限后按「退出码未知」收口（-2 + 断连提示），
        // 不能因为静默被误判成交互阻塞。
        assert_eq!(stop_reason(false, true, false, idle(2.9), false), None);
        assert_eq!(
            stop_reason(false, true, false, idle(3.0), false),
            Some(DrainOutcome::Completed)
        );
    }

    #[test]
    fn exit_status_and_eof_complete_immediately() {
        assert_eq!(
            stop_reason(false, true, true, idle(0.0), false),
            Some(DrainOutcome::Completed)
        );
        // 只有退出码、没等到 EOF：宽限后同样收口。
        assert_eq!(
            stop_reason(false, false, true, idle(3.0), false),
            Some(DrainOutcome::Completed)
        );
    }

    #[test]
    fn hard_deadline_outranks_prompt_evidence() {
        assert_eq!(
            stop_reason(true, false, false, idle(300.0), true),
            Some(DrainOutcome::TimedOut)
        );
    }

    #[test]
    fn silent_commands_are_never_interactive_blocked_on_silence_alone() {
        // 回归锚点：`setsid nohup ... & echo launched; sleep 25; ss ...` 曾因
        // 「静默 = 等待输入」在 15s 被误杀（timeout_secs=60 → timeout/4）。
        // 现在静默预算恒为证据窗口，且没有提示符证据时根本不触发中止：
        // 判定只由 `prompt_evidence` 决定，静默时长不再参与。
        assert_eq!(prompt_idle_budget(), Duration::from_secs(PROMPT_IDLE_SECS));
        let launched = b"launched\n".to_vec();
        assert!(prompt_evidence(&launched, b"").is_none());
        assert!(prompt_evidence(&launched, b"--- \xe7\x9b\x91\xe5\x90\xac ---\n").is_none());
        // 只有停在提示符上才有证据。
        assert!(prompt_evidence(b"", b"Password: ").is_some());
    }
}
