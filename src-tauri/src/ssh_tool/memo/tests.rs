use super::*;

fn temp_root() -> (PathBuf, crate::test_util::TempDirGuard) {
    let guard = crate::test_util::TempDirGuard::new("aha-ssh-memo");
    (guard.path().to_path_buf(), guard)
}

#[test]
fn memo_path_rejects_traversal_and_bad_ids() {
    let root = PathBuf::from("/tmp/jk-memo-test");
    assert!(memo_path_in(&root, "../evil").is_err());
    assert!(memo_path_in(&root, "a/b").is_err());
    assert!(memo_path_in(&root, "").is_err());
    assert!(memo_path_in(&root, "UPPER").is_err());
    let ok = memo_path_in(&root, "prod-web_01").unwrap();
    assert_eq!(
        ok,
        PathBuf::from("/tmp/jk-memo-test/ssh-memos/prod-web_01.md")
    );
}

#[test]
fn parse_splits_sections_and_strips_generated_header() {
    let content = format!(
        "{}\n\n手写前言第一行\n手写前言第二行\n\n## 部署路径\n\n- /opt/app\n\n## 特殊命令\n- systemctl restart app --legacy\n## 已知问题与解法\n\n### 连接池耗尽\n处置：调大 maxPoolSize\n",
        generated_header()
    );
    let parsed = parse_sections(&content);
    assert_eq!(parsed.preamble, "手写前言第一行\n手写前言第二行");
    assert_eq!(parsed.sections.len(), 3);
    assert_eq!(parsed.sections[0].title, "部署路径");
    assert_eq!(parsed.sections[0].body, "- /opt/app");
    assert_eq!(parsed.sections[1].body, "- systemctl restart app --legacy");
    assert_eq!(
        parsed.sections[2].body,
        "### 连接池耗尽\n处置：调大 maxPoolSize"
    );
}

#[test]
fn parse_of_empty_and_header_only_is_empty() {
    let parsed = parse_sections("");
    assert_eq!(parsed.preamble, "");
    assert!(parsed.sections.is_empty());
    let parsed = parse_sections(&format!("{}\n", generated_header()));
    assert_eq!(parsed.preamble, "");
    assert!(parsed.sections.is_empty());
}

#[test]
fn render_parse_roundtrip_is_stable() {
    let mut parsed = ParsedMemo {
        preamble: "自由前言".to_string(),
        ..Default::default()
    };
    apply_upsert(&mut parsed, "部署路径", "- /opt/app");
    apply_upsert(&mut parsed, "特殊命令", "- cmd a\n- cmd b");
    let once = render_memo(&parsed);
    let twice = render_memo(&parse_sections(&once));
    assert_eq!(once, twice);
    let reparsed = parse_sections(&once);
    assert_eq!(reparsed.preamble, "自由前言");
    assert_eq!(reparsed.sections.len(), 2);
    assert_eq!(reparsed.sections[1].title, "特殊命令");
}

#[test]
fn apply_upsert_replaces_in_place_and_keeps_order() {
    let mut parsed = ParsedMemo::default();
    assert!(!apply_upsert(&mut parsed, "部署路径", "- /opt/app"));
    assert!(!apply_upsert(&mut parsed, "特殊命令", "- cmd"));
    // 替换第一段：顺序不变、不产生重复段。
    assert!(apply_upsert(
        &mut parsed,
        "部署路径",
        "- /srv/app\n- /etc/app.conf"
    ));
    assert_eq!(parsed.sections.len(), 2);
    assert_eq!(parsed.sections[0].title, "部署路径");
    assert_eq!(parsed.sections[0].body, "- /srv/app\n- /etc/app.conf");
    assert_eq!(parsed.sections[1].title, "特殊命令");
}

#[test]
fn apply_remove_only_matching_section() {
    let mut parsed = ParsedMemo::default();
    apply_upsert(&mut parsed, "部署路径", "- /opt/app");
    apply_upsert(&mut parsed, "特殊命令", "- cmd");
    assert!(apply_remove(&mut parsed, "部署路径"));
    assert!(!apply_remove(&mut parsed, "不存在"));
    assert_eq!(parsed.sections.len(), 1);
    assert_eq!(parsed.sections[0].title, "特殊命令");
}

#[test]
fn title_validation_normalizes_and_rejects() {
    assert_eq!(validate_memo_title("  部署路径 ").unwrap(), "部署路径");
    // 容忍模型带上前缀。
    assert_eq!(validate_memo_title("## 部署路径").unwrap(), "部署路径");
    assert!(validate_memo_title("   ").is_err());
    assert!(validate_memo_title("##").is_err());
    assert!(validate_memo_title("a\nb").is_err());
    let long: String = "长".repeat(TITLE_MAX_CHARS + 1);
    assert!(validate_memo_title(&long).is_err());
    let max: String = "长".repeat(TITLE_MAX_CHARS);
    assert!(validate_memo_title(&max).is_ok());
}

#[test]
fn check_limits_enforces_total_and_section_caps() {
    let mut parsed = ParsedMemo::default();
    // 单段超限：SECTION_MAX_CHARS + 1。
    let big_body = "长".repeat(SECTION_MAX_CHARS + 1);
    apply_upsert(&mut parsed, "大段", &big_body);
    let rendered = render_memo(&parsed);
    let error = check_limits(&rendered, &parsed).unwrap_err();
    assert!(error.contains("单段上限"), "{error}");

    // 全文超限：3 段各 3000 字符（单段合法，总量 9000+ > 8000）。
    let mut parsed = ParsedMemo::default();
    for index in 0..3 {
        apply_upsert(&mut parsed, &format!("段{index}"), &"长".repeat(3000));
    }
    let rendered = render_memo(&parsed);
    let error = check_limits(&rendered, &parsed).unwrap_err();
    assert!(
        error.contains(&format!("超过备忘录上限 {MEMO_MAX_CHARS}")),
        "{error}"
    );
    // 错误消息带超出量、各段长度清单与最大段落定位，供调用方决定精简哪段。
    assert!(error.contains("超出"), "{error}");
    assert!(error.contains("段0: 3000"), "{error}");
    assert!(error.contains("段2: 3000"), "{error}");
    assert!(error.contains("当前最大的段落"), "{error}");
    assert!(error.contains("压到"), "{error}");

    // 合法内容通过。
    let mut parsed = ParsedMemo::default();
    apply_upsert(&mut parsed, "部署路径", "- /opt/app");
    let rendered = render_memo(&parsed);
    assert!(check_limits(&rendered, &parsed).is_ok());
}

#[test]
fn upsert_strips_copied_title_line_and_converges_duplicates() {
    let (root, _guard) = temp_root();
    let path = memo_path_in(&root, "srv-upsert").unwrap();
    // 历史残留形态：同名两段 + 其他段。
    atomic_write_at(
        &path,
        &format!("{}\n\n## A\nx\n\n## A\ny\n\n## B\nz\n", generated_header()),
    )
    .unwrap();

    // content 首行照抄了标题（## / ### / 纯文本三种模式均剥离）。
    for copied in ["## A\nnew body", "### A\nnew body", "A\nnew body"] {
        let outcome = upsert_section_at(&path, "A", copied).unwrap();
        assert!(outcome.replaced);
        let parsed = parse_sections(&read_content_at(&path).unwrap());
        // 同名收敛为一个，其余段不受影响。
        assert_eq!(parsed.sections.len(), 2);
        assert_eq!(parsed.sections[0].title, "A");
        assert_eq!(parsed.sections[0].body, "new body");
        assert_eq!(parsed.sections[1].title, "B");
    }
    // 成功结果携带段落清单，供调用方自查结构。
    let outcome = upsert_section_at(&path, "C", "新增段").unwrap();
    assert!(!outcome.replaced);
    assert_eq!(outcome.sections.len(), 3);
    assert_eq!(
        outcome.sections[2],
        ("C".to_string(), "新增段".chars().count())
    );
}

#[test]
fn upsert_rejects_heading_lines_in_content() {
    let (root, _guard) = temp_root();
    let path = memo_path_in(&root, "srv-guard").unwrap();
    let error = upsert_section_at(&path, "T", "正文\n## 子标题\n更多").unwrap_err();
    assert!(error.contains("二级标题行"), "{error}");
    // fail-closed：拒绝时未落盘。
    assert_eq!(read_content_at(&path).unwrap(), "");

    // `### ` 子标题是合法的：不触发切段边界，放行。
    upsert_section_at(&path, "T", "正文\n### 子标题\n合法").unwrap();
    let parsed = parse_sections(&read_content_at(&path).unwrap());
    assert_eq!(parsed.sections[0].body, "正文\n### 子标题\n合法");
}

#[test]
fn replace_in_section_partial_update_and_local_delete() {
    let (root, _guard) = temp_root();
    let path = memo_path_in(&root, "srv-replace").unwrap();
    upsert_section_at(&path, "命令", "a\nb\nc").unwrap();

    // 局部更新：唯一命中即替换，其余行不动。
    let outcome = replace_in_section_at(&path, "命令", "b", "B2").unwrap();
    assert!(outcome.replaced);
    let parsed = parse_sections(&read_content_at(&path).unwrap());
    assert_eq!(parsed.sections[0].body, "a\nB2\nc");
    assert_eq!(outcome.sections[0].0, "命令");

    // 局部删除：new_text 为空字符串。
    replace_in_section_at(&path, "命令", "B2", "").unwrap();
    let parsed = parse_sections(&read_content_at(&path).unwrap());
    assert_eq!(parsed.sections[0].body, "a\n\nc");

    // 多行片段替换（连上下行一起定位）。
    replace_in_section_at(&path, "命令", "a\n\nc", "x\ny").unwrap();
    let parsed = parse_sections(&read_content_at(&path).unwrap());
    assert_eq!(parsed.sections[0].body, "x\ny");
}

#[test]
fn replace_in_section_rejects_bad_targets() {
    let (root, _guard) = temp_root();
    let path = memo_path_in(&root, "srv-bad").unwrap();
    upsert_section_at(&path, "重复", "x\nx").unwrap();
    upsert_section_at(&path, "唯一", "目标").unwrap();

    // 段落不存在：报错并列出现有段落标题。
    let error = replace_in_section_at(&path, "不存在", "x", "y").unwrap_err();
    assert!(error.contains("现有段落"), "{error}");
    assert!(error.contains("「重复」"), "{error}");

    // old_text 出现多次：拒绝并提示扩长定位。
    let error = replace_in_section_at(&path, "重复", "x", "y").unwrap_err();
    assert!(error.contains("2 次"), "{error}");

    // old_text 为空。
    let error = replace_in_section_at(&path, "唯一", "  ", "y").unwrap_err();
    assert!(error.contains("old_text 不能为空"), "{error}");

    // new_text 含 ## 标题行：结构防护同样生效。
    let error = replace_in_section_at(&path, "唯一", "目标", "## H\ny").unwrap_err();
    assert!(error.contains("二级标题行"), "{error}");

    // old_text 与 new_text 相同。
    let error = replace_in_section_at(&path, "唯一", "目标", "目标").unwrap_err();
    assert!(error.contains("相同"), "{error}");

    // 同名重复段：无法唯一定位，要求先整段重写收敛。
    let dup_path = memo_path_in(&root, "srv-dup").unwrap();
    atomic_write_at(
        &dup_path,
        &format!("{}\n\n## A\nx\n\n## A\ny\n", generated_header()),
    )
    .unwrap();
    let error = replace_in_section_at(&dup_path, "A", "x", "z").unwrap_err();
    assert!(error.contains("同名重复段"), "{error}");
}

#[test]
fn save_memo_full_rejects_duplicate_titles() {
    let (root, _guard) = temp_root();
    let path = memo_path_in(&root, "srv-full").unwrap();
    let error = save_memo_full_at(
        &path,
        &format!("{}\n\n## A\nx\n\n## A\ny\n", generated_header()),
    )
    .unwrap_err();
    assert!(error.contains("重复出现"), "{error}");
    assert_eq!(read_content_at(&path).unwrap(), "");

    save_memo_full_at(&path, "## A\nx\n\n## B\ny\n").unwrap();
    let parsed = parse_sections(&read_content_at(&path).unwrap());
    assert_eq!(parsed.sections.len(), 2);
}

#[test]
fn atomic_write_read_delete_roundtrip() {
    let (root, _guard) = temp_root();
    let path = memo_path_in(&root, "srv-1").unwrap();
    assert_eq!(read_content_at(&path).unwrap(), "");

    let mut parsed = ParsedMemo::default();
    apply_upsert(&mut parsed, "部署路径", "- /opt/app");
    atomic_write_at(&path, &render_memo(&parsed)).unwrap();

    let content = read_content_at(&path).unwrap();
    assert!(content.starts_with(GENERATED_HEADER_PREFIX));
    assert_eq!(parse_sections(&content).sections[0].title, "部署路径");
    assert!(file_mtime_rfc3339(&path).is_some());
    // 临时文件不残留。
    assert!(!path.with_file_name(".srv-1.md.tmp").exists());

    delete_file_at(&path).unwrap();
    // 幂等：再删一次不报错。
    delete_file_at(&path).unwrap();
    assert_eq!(read_content_at(&path).unwrap(), "");
}

#[test]
fn read_memo_at_missing_file_is_empty_success() {
    let (root, _guard) = temp_root();
    let path = memo_path_in(&root, "no-such").unwrap();
    let payload = read_memo_at(&path).unwrap();
    assert_eq!(payload.content, "");
    assert_eq!(payload.updated_at, None);
}

#[test]
fn replace_validates_result_and_respects_exact_whitespace() {
    let (root, _guard) = temp_root();
    let path = memo_path_in(&root, "srv-merge").unwrap();
    upsert_section_at(&path, "部署", "x## 不能拆段\nM  M").unwrap();
    let before = read_content_at(&path).unwrap();
    let err = replace_in_section_at(&path, "部署", "x", "").unwrap_err();
    assert!(err.contains("二级标题行"));
    assert_eq!(read_content_at(&path).unwrap(), before);
    replace_in_section_at(&path, "部署", "  M", "  N").unwrap();
    assert!(read_content_at(&path).unwrap().contains("M  N"));
}
