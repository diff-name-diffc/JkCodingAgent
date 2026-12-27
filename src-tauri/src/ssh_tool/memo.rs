//! SSH 服务器运维备忘录存储。
//!
//! 每台服务器一份 Markdown 文件：`~/.jkcodingagent/ssh-memos/{server_id}.md`，
//! 记录对该服务器运维长期有价值的必要信息（部署/服务路径、非通用命令与
//! 操作方式、已知问题与解法等）。消费方：
//! - Agent 工具 `ssh_memo_get` / `ssh_memo_save` / `ssh_memo_upsert_section` /
//!   `ssh_memo_replace_in_section` / `ssh_memo_remove_section`
//!   （`agent/tools_core` 工具面）；
//! - 设置页命令 `ssh_tool_get_memo` / `ssh_tool_save_memo`（`commands.rs`）。
//!
//! 防无限增长（fail-closed）：全文 ≤ [`MEMO_MAX_CHARS`] 字符、单段 ≤
//! [`SECTION_MAX_CHARS`] 字符；任何写入先计算写入后的全文长度，超限即拒绝
//! 落盘并返回各段长度清单，由调用方（Agent/用户）先精简合并再重试。
//!
//! 结构防护（针对「更新变累加」的历史 bug）：行首 `## ` 是切段边界，段落
//! 正文里出现 `## ` 开头的行会把段落碎裂成多个顶层段、留下同名残留——
//! 因此写入路径 fail-closed 拒绝正文/替换文本中的 `## ` 标题行，整段重写
//! 时自动剥离照抄 read 输出带进来的首行标题；同名段落只允许存在一个，
//! 整段重写时把历史重复段收敛为一个。局部替换（[`replace_in_section`]）
//! 以「段落标题 + 在该段内恰好出现一次的 old_text」定位，new_text 为空
//! 即删除该片段。
//!
//! 并发与原子性（与 SSH 审计写入一致）：按 server_id 申请写入权
//! 串行化同一文件的读-改-写——持锁期间不做 I/O；落盘用
//! 临时文件 + rename 原子写，避免写一半崩溃留下损坏文件。
//!
//! 路径安全：`server_id` 直接拼进文件路径，必须先过 `validate_server_id`
//! 白名单（小写字母/数字/-/_，≤64 字符），这是目录穿越的唯一闸门。

mod validation;
use validation::{
    check_limits, prepare_section_body, reject_duplicate_titles, reject_heading_lines,
    sections_listing, validate_memo_title,
};

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use chrono::{DateTime, Utc};
use parking_lot::{Condvar, Mutex};

use super::validation::validate_server_id;
use super::SshMemoPayload;

/// 备忘录目录名（`~/.jkcodingagent/` 下）。
pub(crate) const MEMO_DIR_NAME: &str = "ssh-memos";

/// 全文字符上限（Unicode 标量计数），避免单次读取返回过大文本并预留结果包装空间。
pub(crate) const MEMO_MAX_CHARS: usize = 8000;

/// 单段字符上限。
pub(crate) const SECTION_MAX_CHARS: usize = 4000;

/// 段落标题长度上限。
pub(crate) const TITLE_MAX_CHARS: usize = 40;

/// 工具生成的头部说明注释的识别前缀（解析时剥离、写盘时重新生成）。
const GENERATED_HEADER_PREFIX: &str = "<!-- 运维备忘录";

fn generated_header() -> String {
    format!(
        "{GENERATED_HEADER_PREFIX}：由 ssh_memo_* 工具与设置页维护；全文上限 {MEMO_MAX_CHARS} 字符、单段上限 {SECTION_MAX_CHARS} 字符，超限写入会被拒绝。只记录部署路径、特殊命令方式、已知问题与解法等必要信息，禁止记录凭据。 -->"
    )
}

/// 备忘录的一个 `## <标题>` 段落。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MemoSection {
    pub title: String,
    /// 段落正文（不含标题行；首尾空白已修剪）。
    pub body: String,
}

/// 备忘录解析结果：头部注释之外的自由前言 + 段落列表（保持文件内顺序）。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct ParsedMemo {
    /// 首个段落之前的自由文本（用户手写内容），重写时原样保留。
    pub preamble: String,
    pub sections: Vec<MemoSection>,
}

/// upsert 写入结果（供工具层组织成功消息）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MemoWriteOutcome {
    /// true=替换了同名已有段落；false=新增段落。
    pub replaced: bool,
    /// 写后全文字符数。
    pub total_chars: usize,
    /// 写入后的段落清单（标题, 正文字符数）。成功消息向调用方展示，
    /// 供其自查段落结构与用量、及早发现结构异常。
    pub sections: Vec<(String, usize)>,
}

impl MemoWriteOutcome {
    fn of(rendered: &str, parsed: &ParsedMemo, replaced: bool) -> Self {
        MemoWriteOutcome {
            replaced,
            total_chars: rendered.chars().count(),
            sections: parsed
                .sections
                .iter()
                .map(|section| (section.title.clone(), section.body.chars().count()))
                .collect(),
        }
    }
}

// ─── 路径 ───

/// 备忘录文件路径：`~/.jkcodingagent/ssh-memos/{server_id}.md`。
/// `server_id` 先过白名单校验（目录穿越唯一闸门）。
pub(crate) fn memo_path(server_id: &str) -> Result<PathBuf, String> {
    let home = crate::agent::config::resolve_home_dir()
        .map_err(|error| format!("解析用户主目录失败：{error}"))?;
    memo_path_in(&home, server_id)
}

/// 纯路径拼接（可单测）：`root/ssh-memos/{server_id}.md`。
pub(crate) fn memo_path_in(root: &Path, server_id: &str) -> Result<PathBuf, String> {
    validate_server_id(server_id).map_err(|error| format!("非法 server_id：{error}"))?;
    Ok(root.join(MEMO_DIR_NAME).join(format!("{server_id}.md")))
}

// ─── 读 ───

/// 读取备忘录原文（含头部注释）。文件不存在返回空内容（成功语义）。
pub(crate) fn read_memo(server_id: &str) -> Result<SshMemoPayload, String> {
    let path = memo_path(server_id)?;
    read_memo_at(&path)
}

fn read_memo_at(path: &Path) -> Result<SshMemoPayload, String> {
    match fs::read_to_string(path) {
        Ok(content) => Ok(SshMemoPayload {
            content,
            updated_at: file_mtime_rfc3339(path),
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(SshMemoPayload {
            content: String::new(),
            updated_at: None,
        }),
        Err(error) => Err(format!("读取备忘录失败：{error}")),
    }
}

/// 备忘录字符数（文件不存在或不可读为 0）。供 `ssh_list_servers` 投影。
pub(crate) fn memo_char_count(server_id: &str) -> usize {
    memo_path(server_id)
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .map(|content| content.chars().count())
        .unwrap_or(0)
}

// ─── 写：设置页整文保存 ───

/// 设置页人工保存：整文替换。内容做与 Agent 工具相同的上限校验并规范化
/// （剥离旧头部注释、重新生成、段落格式归一）；清空内容视为删除备忘录。
pub(crate) fn save_memo_full(server_id: &str, content: &str) -> Result<SshMemoPayload, String> {
    let path = memo_path(server_id)?;
    // 锁的用途就是串行化本文件的读-改-写，持锁期间不做 I/O。
    let _permit = MemoWritePermit::acquire(server_id);
    save_memo_full_at(&path, content)
}

/// [`save_memo_full`] 的路径注入版本（可单测）。
fn save_memo_full_at(path: &Path, content: &str) -> Result<SshMemoPayload, String> {
    if content.trim().is_empty() {
        delete_file_at(path)?;
        return Ok(SshMemoPayload {
            content: String::new(),
            updated_at: None,
        });
    }
    let mut parsed = parse_sections(content);
    // 段落标题与 Agent 写路径同一约束（非空、≤ TITLE_MAX_CHARS）：否则设置页
    // 存入的段落会被 ssh_memo_upsert_section / ssh_memo_remove_section 的 validate_memo_title 拒绝，
    // 智能体无法定位与维护该段。
    for section in &mut parsed.sections {
        section.title = validate_memo_title(&section.title)
            .map_err(|error| format!("段落标题校验失败：{error}"))?;
    }
    // 同名段落只允许一个：局部替换按标题唯一定位，重复标题会让后续维护
    // （upsert 只碰第一个、局部替换拒绝执行）陷入僵局。
    reject_duplicate_titles(&parsed)?;
    let rendered = render_memo(&parsed);
    check_limits(&rendered, &parsed)?;
    atomic_write_at(path, &rendered)?;
    Ok(SshMemoPayload {
        content: rendered,
        updated_at: Some(Utc::now().to_rfc3339()),
    })
}

// ─── 写：段落级更新（Agent 工具语义）───

/// 按段标题原位替换整段（不存在则追加到末尾）。历史同名重复段在此
/// 收敛为一个。超限或正文含 `## ` 标题行即拒绝写盘。
pub(crate) fn upsert_section(
    server_id: &str,
    title: &str,
    content: &str,
) -> Result<MemoWriteOutcome, String> {
    let title = validate_memo_title(title)?;
    let path = memo_path(server_id)?;
    let _permit = MemoWritePermit::acquire(server_id);
    upsert_section_at(&path, &title, content)
}

/// 段内局部替换：把段落 `title` 正文中恰好出现一次的 `old_text` 替换为
/// `new_text`（`new_text` 为空即删除该片段），适合修正单行/增删个别条目
/// 而无需重写整段。定位失败（段落不存在、同名重复、old_text 出现 0 次或
/// 多次）一律拒绝写盘并给出可行动的指引。
pub(crate) fn replace_in_section(
    server_id: &str,
    title: &str,
    old_text: &str,
    new_text: &str,
) -> Result<MemoWriteOutcome, String> {
    let title = validate_memo_title(title)?;
    let path = memo_path(server_id)?;
    let _permit = MemoWritePermit::acquire(server_id);
    replace_in_section_at(&path, &title, old_text, new_text)
}

/// [`upsert_section`] 的路径注入版本（可单测）：读-改-写不含锁，锁由
/// server_id 包装层持有。
fn upsert_section_at(path: &Path, title: &str, content: &str) -> Result<MemoWriteOutcome, String> {
    let body = prepare_section_body(title, content)?;
    let mut parsed = parse_sections(&read_content_at(path)?);
    let replaced = apply_upsert(&mut parsed, title, &body);
    let rendered = render_memo(&parsed);
    check_limits(&rendered, &parsed)?;
    atomic_write_at(path, &rendered)?;
    Ok(MemoWriteOutcome::of(&rendered, &parsed, replaced))
}

/// [`replace_in_section`] 的路径注入版本（可单测）。
fn replace_in_section_at(
    path: &Path,
    title: &str,
    old_text: &str,
    new_text: &str,
) -> Result<MemoWriteOutcome, String> {
    if old_text.trim().is_empty() {
        return Err(
            "old_text 不能为空。局部删除是把 new_text 传空字符串，而不是省略 old_text".to_string(),
        );
    }
    if old_text == new_text {
        return Err(
            "old_text 与 new_text 相同，不会产生任何变更；如需保持原样请勿调用".to_string(),
        );
    }
    reject_heading_lines(new_text, "new_text")?;
    let mut parsed = parse_sections(&read_content_at(path)?);
    let same_title = parsed.sections.iter().filter(|s| s.title == title).count();
    if same_title == 0 {
        return Err(format!(
            "备忘录中不存在段落「{title}」，无法局部替换。现有段落：{}。局部替换只能修改已有段落；新内容请用 ssh_memo_upsert_section 的 body 参数整段写入",
            sections_listing(&parsed)
        ));
    }
    if same_title > 1 {
        return Err(format!(
            "段落「{title}」存在 {same_title} 个同名重复段（历史残留），无法唯一定位。请先用 ssh_memo_upsert_section 的 body 参数整段重写该标题，将其收敛为一个段落"
        ));
    }
    let Some(section) = parsed.sections.iter_mut().find(|s| s.title == title) else {
        return Err(format!("定位段落「{title}」失败"));
    };
    let occurrences = section.body.match_indices(old_text).count();
    match occurrences {
        0 => Err(format!(
            "段落「{title}」中没有找到要替换的文本：{old_text:?}。请先 ssh_memo_get 核对原文（注意空格与标点的全角/半角差异）后重试"
        )),
        1 => {
            section.body = section.body.replacen(old_text, new_text, 1).trim().to_string();
            // 删除行前缀或拼接井号也可能产生新段落，须校验合并后的实际正文。
            reject_heading_lines(&section.body, "替换结果")?;
            let rendered = render_memo(&parsed);
            check_limits(&rendered, &parsed)?;
            atomic_write_at(path, &rendered)?;
            Ok(MemoWriteOutcome::of(&rendered, &parsed, true))
        }
        n => Err(format!(
            "要替换的文本在段落「{title}」中出现 {n} 次，无法确定目标。请把 old_text 扩长到能唯一定位（连同上下文行一起复制）后重试"
        )),
    }
}

/// 删除整段。返回 false 表示备忘录中不存在该段（未做任何写入）。
pub(crate) fn remove_section(server_id: &str, title: &str) -> Result<bool, String> {
    let title = validate_memo_title(title)?;
    let path = memo_path(server_id)?;
    let _permit = MemoWritePermit::acquire(server_id);
    let mut parsed = parse_sections(&read_content_at(&path)?);
    if !apply_remove(&mut parsed, &title) {
        return Ok(false);
    }
    let rendered = render_memo(&parsed);
    atomic_write_at(&path, &rendered)?;
    Ok(true)
}

/// 删除备忘录文件（服务器删除时的级联清理）。幂等：文件不存在视为成功。
pub(crate) fn delete_memo_file(server_id: &str) -> Result<(), String> {
    let path = memo_path(server_id)?;
    let _permit = MemoWritePermit::acquire(server_id);
    delete_file_at(&path)
}

// ─── 纯函数：解析 / 渲染 / 段落操作 / 校验 ───

/// 按行首 `## ` 切段。工具生成的头部注释被剥离；首个段落前的其余自由
/// 文本进 `preamble`（重写时保留）。段落正文与前言的首尾空白被修剪。
pub(crate) fn parse_sections(content: &str) -> ParsedMemo {
    let mut preamble_lines: Vec<&str> = Vec::new();
    let mut sections: Vec<MemoSection> = Vec::new();
    let mut current: Option<(String, Vec<&str>)> = None;
    for line in content.split('\n') {
        if let Some(raw_title) = line.strip_prefix("## ") {
            if let Some((title, body)) = current.take() {
                sections.push(MemoSection {
                    title,
                    body: join_trim(&body),
                });
            }
            current = Some((raw_title.trim().to_string(), Vec::new()));
        } else if let Some((_, body)) = current.as_mut() {
            body.push(line);
        } else if !line.trim_start().starts_with(GENERATED_HEADER_PREFIX) {
            preamble_lines.push(line);
        }
    }
    if let Some((title, body)) = current.take() {
        sections.push(MemoSection {
            title,
            body: join_trim(&body),
        });
    }
    ParsedMemo {
        preamble: join_trim(&preamble_lines),
        sections,
    }
}

/// 渲染整文：头部注释 + 前言 + 各段。与 [`parse_sections`] 构成稳定往返
/// （render(parse(render(parse(x)))) == render(parse(x))）。
pub(crate) fn render_memo(parsed: &ParsedMemo) -> String {
    let mut out = generated_header();
    out.push('\n');
    if !parsed.preamble.is_empty() {
        out.push('\n');
        out.push_str(&parsed.preamble);
        out.push('\n');
    }
    for section in &parsed.sections {
        out.push('\n');
        out.push_str("## ");
        out.push_str(&section.title);
        out.push('\n');
        if !section.body.is_empty() {
            out.push('\n');
            out.push_str(&section.body);
            out.push('\n');
        }
    }
    out
}

/// 原位替换同名段落，不存在则追加到末尾；同名的历史重复段在此收敛为
/// 一个（只保留被替换的首个，其余删除）。返回是否替换。
pub(crate) fn apply_upsert(parsed: &mut ParsedMemo, title: &str, body: &str) -> bool {
    let mut replaced = false;
    parsed.sections.retain_mut(|section| {
        if section.title == title {
            if replaced {
                // 同名只留第一个，防止历史重复段在新写入后继续残留。
                return false;
            }
            section.body = body.to_string();
            replaced = true;
        }
        true
    });
    if !replaced {
        parsed.sections.push(MemoSection {
            title: title.to_string(),
            body: body.to_string(),
        });
    }
    replaced
}

/// 删除同名段落。返回是否删除。
pub(crate) fn apply_remove(parsed: &mut ParsedMemo, title: &str) -> bool {
    let before = parsed.sections.len();
    parsed.sections.retain(|section| section.title != title);
    parsed.sections.len() < before
}

fn join_trim(lines: &[&str]) -> String {
    lines.join("\n").trim().to_string()
}

// ─── 文件 I/O 基础设施 ───

/// 写线程只在登记与释放 server_id 时持锁，文件 I/O 在锁外执行。
#[derive(Default)]
struct MemoWriters {
    active: Mutex<HashSet<String>>,
    changed: Condvar,
}

struct MemoWritePermit<'a> {
    writers: &'static MemoWriters,
    server_id: &'a str,
}

impl<'a> MemoWritePermit<'a> {
    fn acquire(server_id: &'a str) -> Self {
        static WRITERS: OnceLock<MemoWriters> = OnceLock::new();
        let writers = WRITERS.get_or_init(MemoWriters::default);
        let mut active = writers.active.lock();
        while active.contains(server_id) {
            writers.changed.wait(&mut active);
        }
        active.insert(server_id.to_string());
        Self { writers, server_id }
    }
}

impl Drop for MemoWritePermit<'_> {
    fn drop(&mut self) {
        self.writers.active.lock().remove(self.server_id);
        self.writers.changed.notify_all();
    }
}

fn read_content_at(path: &Path) -> Result<String, String> {
    match fs::read_to_string(path) {
        Ok(content) => Ok(content),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(error) => Err(format!("读取备忘录失败：{error}")),
    }
}

/// 原子写：先写同目录临时文件再 rename，避免写一半崩溃留下半个文件。
fn atomic_write_at(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("创建备忘录目录失败：{error}"))?;
    }
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "备忘录文件名非法".to_string())?;
    let tmp_path = path.with_file_name(format!(".{file_name}.tmp"));
    fs::write(&tmp_path, content).map_err(|error| format!("写入备忘录失败：{error}"))?;
    fs::rename(&tmp_path, path).map_err(|error| format!("写入备忘录失败：{error}"))
}

fn delete_file_at(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("删除备忘录文件失败：{error}")),
    }
}

fn file_mtime_rfc3339(path: &Path) -> Option<String> {
    let metadata = fs::metadata(path).ok()?;
    let modified = metadata.modified().ok()?;
    Some(DateTime::<Utc>::from(modified).to_rfc3339())
}

#[cfg(test)]
mod tests;
