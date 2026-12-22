//! exec 通道的「等待交互输入」证据判定。
//!
//! 只在**当前未结束的最后一行**上找证据，绝不把「静默」当成交互信号。
//!
//! 为什么静默不是证据：exec 通道在命令启动后即写入 stdin 并立刻 `eof()`
//! （见 `exec_drain`），读 stdin 的程序在 EOF 后会立即拿到返回、不会无限阻塞；
//! 能长时间静默的只有慢命令（sleep、备份、大目录扫描、慢查询）与直接读
//! `/dev/tty` 的程序（sudo / ssh 指纹 / passwd）。前者是正常任务，后者不可从
//! 输出侧观测到提示符。因此静默由调用方的硬超时治理，本模块只回答一件事：
//! 输出是否**停在一个提示符上**。
//!
//! 判定纪律（词表与行尾形态来自 `prompt_rules`，与读屏的
//! `term/interaction.rs` 同源）：
//! 1. 只看未结束行——以 `\n` / `\r` 结尾的输出意味着当前没有停在提示符上；
//! 2. 只认短行——被截断的日志行不是提示符（`PROMPT_LINE_MAX_CHARS`）；
//! 3. 提示形态 + 关键词双重条件——`password updated`、`grep password` 这类
//!    只是出现关键词的日志行不构成证据，必须同时带行尾提示标记或括号选项。

use std::borrow::Cow;

use super::prompt_rules::{
    contains_any, ends_with_prompt_mark, CHOICE_TOKENS, CONFIRM_NEEDLES, CREDENTIAL_NEEDLES,
    HOST_KEY_NEEDLES, KEY_PRESS_NEEDLES,
};

/// 提示符行最长字符数：超过它不是「停在提示符上」，而是被截断/超长的日志行。
const PROMPT_LINE_MAX_CHARS: usize = 160;

/// 扫描窗口字节数：一行提示符远小于此值，按字节取尾部即可（UTF-8 最多 4 字节）。
const TAIL_SCAN_BYTES: usize = PROMPT_LINE_MAX_CHARS * 4;

/// 返回命中的提示符类别（用户可读），无证据时返 None。
pub(super) fn prompt_evidence(stdout: &[u8], stderr: &[u8]) -> Option<&'static str> {
    // stderr 优先：密码/口令/主机指纹类提示多数走 stderr；
    // 但两路都要试——stdout 侧的确认提示同样是证据。
    [stderr, stdout]
        .into_iter()
        .filter_map(unterminated_line)
        .find_map(|line| classify_prompt_line(&line))
}

/// 取出「尚未结束的最后一行」。输出以换行/回车结尾时返回 None：
/// 说明光标没有停在提示符上，后续只可能是更多输出。
fn unterminated_line(buf: &[u8]) -> Option<String> {
    if buf.is_empty() {
        return None;
    }
    let rest = buf
        .get(buf.len().saturating_sub(TAIL_SCAN_BYTES)..)
        .unwrap_or(buf);
    let text = tail_text(rest);
    if text.ends_with('\n') || text.ends_with('\r') {
        return None;
    }
    let line = text
        .rsplit(['\n', '\r'])
        .next()
        .unwrap_or_default()
        .to_string();
    // 进度条原地刷新（`\r` 分段）与 ANSI 着色都会让提示符行尾带控制序列，
    // 去掉尾部 SGR/CSI 后才谈得上「以冒号/方括号结尾」。
    Some(strip_trailing_ansi(&line).trim_end().to_string())
}

/// 把尾部字节解成文本。
///
/// 分包与窗口切片都会把多字节字符切断，因此先按「头部最多残缺 3 字节」逐字节
/// 试探，再按「尾部最多残缺 3 字节」取最长有效前缀——这两种情况仍是 UTF-8，
/// 不能因为断口把整行判成别的编码。整段确实不是 UTF-8 时按 GBK 兜底：远端中文
/// 提示常见 GBK/GB18030 编码，纯 lossy 会把「密码：」变成一串 U+FFFD，让证据档
/// 对这类机器失明。
fn tail_text(bytes: &[u8]) -> Cow<'_, str> {
    for skip in 0..bytes.len().min(3) {
        let rest = &bytes[skip..];
        match std::str::from_utf8(rest) {
            Ok(text) => return Cow::Borrowed(text),
            Err(error) => {
                let valid = error.valid_up_to();
                if valid > 0 && valid + 3 >= rest.len() {
                    return Cow::Borrowed(std::str::from_utf8(&rest[..valid]).unwrap_or_default());
                }
            }
        }
    }
    let (gbk, _, gbk_errors) = encoding_rs::GBK.decode(bytes);
    if gbk_errors {
        Cow::Owned(String::from_utf8_lossy(bytes).into_owned())
    } else {
        gbk
    }
}

/// 按单一提示符行给出证据类别。
fn classify_prompt_line(line: &str) -> Option<&'static str> {
    if line.is_empty() || line.chars().count() > PROMPT_LINE_MAX_CHARS {
        return None;
    }
    let lower = line.to_ascii_lowercase();
    let marked = ends_with_prompt_mark(line);

    // 1) 凭据提示：关键词 + 提示形态（`Password:` / `密码：` / `Enter passphrase ...: `）。
    if marked && contains_any(&lower, CREDENTIAL_NEEDLES) {
        return Some("密码/口令提示");
    }

    // 2) SSH 主机指纹确认：提示语自证，不要求行尾标记。
    if contains_any(&lower, HOST_KEY_NEEDLES) {
        return Some("主机指纹确认");
    }

    // 3) 确认/选项提示：括号选项自证，或关键词 + 行尾标记。
    if contains_any(&lower, CHOICE_TOKENS) {
        return Some("y/n 确认");
    }
    if marked && contains_any(&lower, CONFIRM_NEEDLES) {
        return Some("确认提示");
    }

    // 4) 按键继续：提示语自证，不要求行尾标记。
    if contains_any(&lower, KEY_PRESS_NEEDLES) {
        return Some("按键继续");
    }
    None
}

/// 去掉尾部的 ANSI CSI / SGR 序列（`\x1b[...m`、`\x1b[K` 等）。
fn strip_trailing_ansi(line: &str) -> String {
    let mut text = line.trim_end().to_string();
    while let Some(index) = text.rfind('\u{1b}') {
        let tail = &text[index + 1..];
        let is_csi = tail
            .strip_prefix('[')
            .map(|body| {
                body.ends_with(['m', 'K', 'J', 'h', 'l'])
                    && body[..body.len().saturating_sub(1)]
                        .chars()
                        .all(|ch| ch.is_ascii_digit() || matches!(ch, ';' | '?' | '>' | '=' | '!'))
            })
            .unwrap_or(false);
        if !is_csi {
            break;
        }
        text.truncate(index);
        text = text.trim_end().to_string();
    }
    text
}

#[cfg(test)]
mod tests {
    use super::{classify_prompt_line, prompt_evidence, unterminated_line};

    fn evidence(stdout: &str, stderr: &str) -> Option<&'static str> {
        prompt_evidence(stdout.as_bytes(), stderr.as_bytes())
    }

    #[test]
    fn real_prompts_are_evidence() {
        assert_eq!(evidence("", "Password: "), Some("密码/口令提示"));
        assert_eq!(
            evidence("", "Enter passphrase for key 'x': "),
            Some("密码/口令提示")
        );
        assert_eq!(evidence("密码：", ""), Some("密码/口令提示"));
        assert_eq!(
            evidence("Continue? [Y/n] ", ""),
            Some("y/n 确认"),
            "括号选项自证"
        );
        assert_eq!(
            evidence("Do you want to continue? [yes/no] ", ""),
            Some("y/n 确认")
        );
        assert_eq!(evidence("Are you sure? (y/n) ", ""), Some("y/n 确认"));
        assert_eq!(
            evidence(
                "Are you sure you want to continue connecting (yes/no/[fingerprint])? ",
                ""
            ),
            Some("主机指纹确认")
        );
        assert_eq!(evidence("是否继续执行？", ""), Some("确认提示"));
        assert_eq!(evidence("Press any key to continue", ""), Some("按键继续"));
        assert_eq!(evidence("", "Press RETURN to continue"), Some("按键继续"));
    }

    /// 本工具误报的两大来源：静默与「只是提到关键词」的日志行。
    #[test]
    fn log_lines_and_history_are_not_evidence() {
        // 静默不是证据：没有任何输出时不存在提示符。
        assert_eq!(evidence("", ""), None);
        assert_eq!(evidence("launched\n", "--- 监听 ---\n"), None);
        // 以换行结束 = 没有停在提示符上（哪怕上一行就是 Password: 提示）。
        assert_eq!(evidence("", "Password:\nreading database\n"), None);
        assert_eq!(evidence("Password:\n", ""), None);
        // 关键词出现在日志行里（无提示形态）不构成证据。
        assert_eq!(evidence("", "password updated successfully\n"), None);
        assert_eq!(evidence("passwordless login enabled", ""), None);
        // grep password 的输出：命中行是普通文本，行尾无提示标记。
        assert_eq!(
            evidence("/etc/nginx/sub/clash-hk.yaml:password: ***", ""),
            None
        );
        // 超长行不是提示符（被截断的日志行）。
        let long = format!("{}password:", "x".repeat(200));
        assert_eq!(evidence(&long, ""), None);
    }

    #[test]
    fn stderr_prompt_wins_but_stdout_prompt_is_still_found() {
        assert_eq!(
            evidence("Continue? [y/n] ", "Password: "),
            Some("密码/口令提示")
        );
        assert_eq!(evidence("Continue? [y/n] ", ""), Some("y/n 确认"));
        assert_eq!(
            evidence("Continue? [y/n] ", "some stderr log\n"),
            Some("y/n 确认")
        );
    }

    #[test]
    fn unterminated_line_handles_carriage_returns_and_utf8_boundaries() {
        // 进度条原地刷新：最后一段没有提示形态。
        assert_eq!(
            unterminated_line(b"\r100% complete"),
            Some("100% complete".into())
        );
        // `\r` 结尾同样意味着光标不在提示符上。
        assert_eq!(unterminated_line(b"Progress\r"), None);
        // 尾部 ANSI 着色不应掩盖提示形态（去色在取行阶段完成）。
        assert_eq!(
            prompt_evidence("\u{1b}[1mPassword:\u{1b}[0m".as_bytes(), b""),
            Some("密码/口令提示")
        );
        assert_eq!(classify_prompt_line("Password:"), Some("密码/口令提示"));
        // 头部切断半个汉字：断口丢弃后仍是完整文本，证据不丢。
        let mut head_cut = vec![0xE4, 0xB8];
        head_cut.extend_from_slice("确认？".as_bytes());
        assert_eq!(
            unterminated_line(&head_cut).as_deref(),
            Some("确认？"),
            "窗口头部切断不应破坏整行解码"
        );
        assert_eq!(prompt_evidence(&head_cut, b""), Some("确认提示"));
        // 尾部切断下一个多字节字符：取最长有效前缀，「确认？」仍完整可判。
        let mut tail_cut = "确认？".as_bytes().to_vec();
        tail_cut.extend_from_slice(&"密".as_bytes()[..2]);
        assert_eq!(
            prompt_evidence(&tail_cut, b""),
            Some("确认提示"),
            "分包尾部切断不应把已完整的提示判没"
        );
    }

    #[test]
    fn gbk_encoded_prompts_are_still_evidence() {
        // 远端中文提示常见 GBK/GB18030：纯 UTF-8 lossy 会把它变成一串 U+FFFD。
        let password = encoding_rs::GBK.encode("密码：").0.into_owned();
        assert_eq!(prompt_evidence(&password, b""), Some("密码/口令提示"));
        let confirm = encoding_rs::GBK.encode("是否继续？").0.into_owned();
        assert_eq!(prompt_evidence(&confirm, b""), Some("确认提示"));
        // ASCII 提示在 GBK 下字节相同，本来就命中；这里钉死回归。
        let ascii = encoding_rs::GBK.encode("Password: ").0.into_owned();
        assert_eq!(prompt_evidence(&ascii, b""), Some("密码/口令提示"));
    }
}
