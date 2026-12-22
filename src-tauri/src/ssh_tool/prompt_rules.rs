//! exec 通道与读屏共用的「提示符词表 + 行尾形态」单一出处。
//!
//! 两个判定站点关注点不同：
//! - `ssh_tool::prompt_detect`（exec 末行证据）只回答「是否停在提示符上」，
//!   由调用方决定中止；
//! - `ssh_tool::term::interaction`（读屏光标行提示）还要给出应答模板与凭据红线。
//!
//! 但两者的**词表与行尾形态必须同源**：各自维护词表会让同一台机器上出现
//! 「ssh_exec 判成交互、ssh_term_read 却不提示」这类漂移。各自的额外模式
//! （编辑器/分页器提示、shell/REPL 提示符）与文案仍留在各自模块，因为那些
//! 只在某一条通路上才有意义。

/// 凭据类提示关键词（需配合行尾提示标记）。
pub(crate) const CREDENTIAL_NEEDLES: &[&str] = &[
    "password",
    "passphrase",
    "passcode",
    "密码",
    "口令",
    "verification code",
    "one-time password",
];

/// SSH 主机指纹确认：提示语自证，不要求行尾标记。
pub(crate) const HOST_KEY_NEEDLES: &[&str] = &[
    "(yes/no/[fingerprint])",
    "continue connecting",
    "host key verification",
];

/// 括号选项（y/n 类）：提示语自证。
pub(crate) const CHOICE_TOKENS: &[&str] = &["[y/n]", "(y/n)", "[yes/no]", "(yes/no)"];

/// 确认类关键词（需配合行尾提示标记）。
pub(crate) const CONFIRM_NEEDLES: &[&str] = &[
    "are you sure",
    "do you want to continue",
    "continue?",
    "proceed?",
    "是否",
    "确认",
    "确定",
];

/// 「按回车继续」子集：读屏需要单独给它回车应答模板，因此与下面的大集合分开。
pub(crate) const ENTER_NEEDLES: &[&str] = &[
    "press enter",
    "press return",
    "press <enter>",
    "press <return>",
    "hit enter",
    "hit return",
    "hit <enter>",
    "hit <return>",
    "按回车",
];

/// 按键继续：提示语自证（`ENTER_NEEDLES` 的超集）。
pub(crate) const KEY_PRESS_NEEDLES: &[&str] = &[
    "press any key",
    "press enter",
    "press return",
    "press <enter>",
    "press <return>",
    "hit enter",
    "hit return",
    "hit <enter>",
    "hit <return>",
    "按任意键",
    "按回车",
];

/// 行尾是否带「在此等待输入」的形态标记。
///
/// 提示符不会以换行结束，通常停在冒号、问号、方括号或括号上；这一条是
/// 「关键词出现过」与「光标停在等待输入的位置」之间的关键区分。
pub(crate) fn ends_with_prompt_mark(line: &str) -> bool {
    line.ends_with([':', '：', '?', '？', ']', ')', '>', '»'])
}

/// 大小写不敏感包含（调用方先把行按 ASCII 小写化）。
pub(crate) fn contains_any(lowercase_line: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| lowercase_line.contains(needle))
}

#[cfg(test)]
mod tests {
    use super::{contains_any, ends_with_prompt_mark, CONFIRM_NEEDLES, CREDENTIAL_NEEDLES};

    #[test]
    fn prompt_mark_covers_colon_question_and_bracket_forms() {
        for line in [
            "Password:",
            "密码：",
            "Continue?",
            "是否继续？",
            "[Y/n]",
            "(yes/no)",
            ">",
        ] {
            assert!(ends_with_prompt_mark(line), "{line}");
        }
        for line in ["password updated", "100% complete", "done."] {
            assert!(!ends_with_prompt_mark(line), "{line}");
        }
    }

    #[test]
    fn enter_needles_are_a_subset_of_key_press_needles() {
        for needle in super::ENTER_NEEDLES {
            assert!(
                super::KEY_PRESS_NEEDLES.contains(needle),
                "{needle} 必须在按键继续集合内，否则两处判定会漂移"
            );
        }
    }

    #[test]
    fn shared_needles_do_not_match_plain_log_lines_without_a_mark() {
        // 词表本身只做「包含」；形态条件由站点自己叠加，这里钉死「仅包含不等于证据」。
        assert!(contains_any("password updated", CREDENTIAL_NEEDLES));
        assert!(!ends_with_prompt_mark("password updated"));
        assert!(contains_any("are you sure?", CONFIRM_NEEDLES));
        assert!(contains_any("是否继续执行？", CONFIRM_NEEDLES));
        assert!(!contains_any("running backup", CONFIRM_NEEDLES));
    }
}
