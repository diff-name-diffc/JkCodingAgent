//! 运维备忘录标题、正文结构与长度约束。
use super::{ParsedMemo, MEMO_MAX_CHARS, SECTION_MAX_CHARS, TITLE_MAX_CHARS};

/// 段落标题校验并规范化：非空、trim、剥离前导 `#`、≤ [`TITLE_MAX_CHARS`]
/// 字符、不含换行。返回规范化后的标题。
pub(super) fn validate_memo_title(title: &str) -> Result<String, String> {
    let normalized = title.trim().trim_start_matches('#').trim();
    if normalized.is_empty() {
        return Err("段落标题（title）不能为空".to_string());
    }
    if normalized.contains('\n') || normalized.contains('\r') {
        return Err("段落标题（title）不能包含换行".to_string());
    }
    if normalized.chars().count() > TITLE_MAX_CHARS {
        return Err(format!(
            "段落标题（title）不能超过 {TITLE_MAX_CHARS} 个字符"
        ));
    }
    Ok(normalized.to_string())
}

/// 全文 + 单段上限校验（fail-closed，超限拒绝写盘）。
/// `rendered` 是即将写入的完整文件内容。
pub(super) fn check_limits(rendered: &str, parsed: &ParsedMemo) -> Result<(), String> {
    for section in &parsed.sections {
        let section_chars = section.body.chars().count();
        if section_chars > SECTION_MAX_CHARS {
            return Err(format!(
                "段落「{}」{} 字符，超过单段上限 {SECTION_MAX_CHARS} 字符（超出 {} 字符）；请精简该段",
                section.title,
                section_chars,
                section_chars - SECTION_MAX_CHARS
            ));
        }
    }
    let total = rendered.chars().count();
    if total > MEMO_MAX_CHARS {
        return Err(limit_exceeded_message(total, parsed));
    }
    Ok(())
}

fn limit_exceeded_message(total: usize, parsed: &ParsedMemo) -> String {
    let over = total - MEMO_MAX_CHARS;
    let listing = parsed
        .sections
        .iter()
        .map(|section| format!("{}: {}", section.title, section.body.chars().count()))
        .collect::<Vec<_>>()
        .join("；");
    let largest_hint = parsed
        .sections
        .iter()
        .max_by_key(|section| section.body.chars().count())
        .map(|section| {
            format!(
                "当前最大的段落是「{}」（{} 字符）。",
                section.title,
                section.body.chars().count()
            )
        })
        .unwrap_or_default();
    format!(
        "写入后全文 {total} 字符，超过备忘录上限 {MEMO_MAX_CHARS} 字符（超出 {over} 字符），已拒绝写入。当前各段字符数——{listing}。{largest_hint}处理方式：对最大的段落合并去重、删除过时内容后用 ssh_memo_upsert_section 的 title 和 body 整段重写更短的版本，或用局部替换（new_text 传空字符串）删除过时片段、ssh_memo_remove_section 删除过时段落，把全文压到 {MEMO_MAX_CHARS} 字符以内再重试本次写入"
    )
}

/// 段落正文规范化：首尾修剪，与 `parse_sections` 的 `join_trim` 语义一致，
/// 保证 render→parse 往返稳定。
fn normalize_body(body: &str) -> String {
    body.trim().to_string()
}

/// 整段重写前的正文结构校验与规范化：剥离照抄 read 输出带进来的首行
/// 标题（`## 标题` / `### 标题` / 纯标题文本），再拒绝正文中其余 `## `
/// 标题行（行首 `## ` 是切段边界，混入正文会把段落碎裂），最后做单段
/// 上限检查。
pub(super) fn prepare_section_body(title: &str, content: &str) -> Result<String, String> {
    let body = normalize_body(strip_copied_title_line(content.trim(), title));
    reject_heading_lines(&body, "body")?;
    if body.chars().count() > SECTION_MAX_CHARS {
        return Err(format!(
            "段落「{title}」内容 {} 字符，超过单段上限 {SECTION_MAX_CHARS} 字符（超出 {} 字符）；请合并去重、只留必要信息后重写",
            body.chars().count(),
            body.chars().count() - SECTION_MAX_CHARS
        ));
    }
    Ok(body)
}

/// 剥离照抄 read 输出时把段落标题行带进 content 的首行模式：首行剥离
/// 前导 `#` 并修剪后恰好等于标题文本即视为照抄，返回其余内容。
fn strip_copied_title_line<'a>(body: &'a str, title: &str) -> &'a str {
    let Some(first_line) = body.split('\n').next() else {
        return body;
    };
    if first_line.trim_start_matches('#').trim() == title {
        body[first_line.len()..].trim_start_matches('\n')
    } else {
        body
    }
}

/// 拒绝文本中出现行首 `## ` 的行——它们是 parse_sections 的切段边界，
/// 混进段落正文会把段落碎裂成多个顶层段（历史「更新变累加」bug 的根因）。
/// 子标题应使用 `### ` 或加粗。
pub(super) fn reject_heading_lines(text: &str, param_name: &str) -> Result<(), String> {
    for line in text.lines() {
        if let Some(heading) = line.strip_prefix("## ") {
            return Err(format!(
                "参数 {param_name} 中出现二级标题行「{heading}」：段落正文内不能用 `## ` 开头的行（会破坏段落结构）。子标题请改用 `### ` 或加粗；要开新段落请用新的 title 再次调用 ssh_memo_upsert_section"
            ));
        }
    }
    Ok(())
}

/// 同名段落只允许一个（局部替换按标题唯一定位）。
pub(super) fn reject_duplicate_titles(parsed: &ParsedMemo) -> Result<(), String> {
    let mut seen: Vec<&str> = Vec::new();
    for section in &parsed.sections {
        if seen.contains(&section.title.as_str()) {
            return Err(format!(
                "段落标题「{}」重复出现，每个标题只能对应一个段落（ssh_memo_replace_in_section 的局部替换按标题唯一定位）。请合并同名段落后再保存；当前重复段：{}",
                section.title,
                parsed
                    .sections
                    .iter()
                    .filter(|s| s.title == section.title)
                    .map(|s| format!("{}: {} 字符", s.title, s.body.chars().count()))
                    .collect::<Vec<_>>()
                    .join("；")
            ));
        }
        seen.push(&section.title);
    }
    Ok(())
}

/// 错误消息用的段落标题清单。
pub(super) fn sections_listing(parsed: &ParsedMemo) -> String {
    if parsed.sections.is_empty() {
        return "（无段落）".to_string();
    }
    parsed
        .sections
        .iter()
        .map(|section| format!("「{}」", section.title))
        .collect::<Vec<_>>()
        .join("、")
}
