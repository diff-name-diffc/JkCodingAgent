use super::*;
use crate::test_util::TempDirGuard;
use std::collections::HashSet;

fn scene_json(name: &str) -> String {
    json!({
        "type": "excalidraw",
        "version": 2,
        "source": "test",
        "elements": [],
        "appState": { "name": name },
        "files": {},
    })
    .to_string()
}

#[test]
fn canvas_id_whitelist() {
    assert!(is_valid_canvas_id("abc-DEF_123"));
    assert!(is_valid_canvas_id(&uuid::Uuid::new_v4().to_string()));
    assert!(!is_valid_canvas_id(""));
    assert!(!is_valid_canvas_id("../escape"));
    assert!(!is_valid_canvas_id("a/b"));
    assert!(!is_valid_canvas_id("a b"));
    assert!(!is_valid_canvas_id(&"x".repeat(65)));
}

#[test]
fn canvas_name_sanitized() {
    assert_eq!(sanitize_canvas_name("  我的画板  "), "我的画板");
    assert_eq!(sanitize_canvas_name("   "), DEFAULT_CANVAS_NAME);
    assert_eq!(sanitize_canvas_name(""), DEFAULT_CANVAS_NAME);
    let long = "长".repeat(120);
    assert_eq!(
        sanitize_canvas_name(&long).chars().count(),
        MAX_CANVAS_NAME_CHARS
    );
}

#[test]
fn save_then_load_round_trip() {
    let dir = TempDirGuard::new("arch-canvas");
    let meta = save_in_dir(dir.path(), None, "  系统架构 ", &scene_json("ignored")).unwrap();
    assert_eq!(meta.name, "系统架构");
    assert_eq!(meta.created_at, meta.updated_at);

    let loaded = load_in_dir(dir.path(), &meta.id).unwrap();
    assert_eq!(loaded.meta, meta);
    // 展示名以保存时的 name 为准注入 appState.name。
    assert_eq!(name_from_scene_json(&loaded.data_json), "系统架构");

    let list = list_in_dir(dir.path()).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, meta.id);
}

#[test]
fn save_existing_updates_name_and_updated_at() {
    let dir = TempDirGuard::new("arch-canvas");
    let meta = save_in_dir(dir.path(), None, "v1", &scene_json("v1")).unwrap();
    let updated = save_in_dir(
        dir.path(),
        Some(meta.id.clone()),
        "v2",
        &scene_json("stale"),
    )
    .unwrap();
    assert_eq!(updated.id, meta.id);
    assert_eq!(updated.name, "v2");
    assert_eq!(updated.created_at, meta.created_at);
    assert!(updated.updated_at >= meta.updated_at);
    assert_eq!(list_in_dir(dir.path()).unwrap().len(), 1);
}

#[test]
fn reconcile_drops_missing_and_adopts_orphans() {
    let dir = TempDirGuard::new("arch-canvas");
    let keep = save_in_dir(dir.path(), None, "保留", &scene_json("保留")).unwrap();
    let gone = save_in_dir(dir.path(), None, "被删", &scene_json("被删")).unwrap();
    fs::remove_file(canvas_file_path(dir.path(), &gone.id)).unwrap();
    // 手工拷入的孤儿文件（索引无条目）。
    fs::write(
        dir.path().join("manual-copy.excalidraw"),
        scene_json("手工拷入"),
    )
    .unwrap();

    let list = list_in_dir(dir.path()).unwrap();
    let ids: HashSet<&str> = list.iter().map(|m| m.id.as_str()).collect();
    assert!(ids.contains(keep.id.as_str()));
    assert!(!ids.contains(gone.id.as_str()));
    assert!(ids.contains("manual-copy"));
    let orphan = list.iter().find(|m| m.id == "manual-copy").unwrap();
    assert_eq!(orphan.name, "手工拷入");
}

#[test]
fn delete_is_idempotent_and_cleans_index() {
    let dir = TempDirGuard::new("arch-canvas");
    let meta = save_in_dir(dir.path(), None, "待删", &scene_json("待删")).unwrap();
    assert!(delete_in_dir(dir.path(), &meta.id).unwrap());
    assert!(list_in_dir(dir.path()).unwrap().is_empty());
    // 文件已缺失再删仍为成功（幂等）。
    assert!(delete_in_dir(dir.path(), &meta.id).unwrap());
}

#[test]
fn rename_patches_index_and_scene_name() {
    let dir = TempDirGuard::new("arch-canvas");
    let meta = save_in_dir(dir.path(), None, "旧名", &scene_json("旧名")).unwrap();
    let renamed = save_in_dir(
        dir.path(),
        Some(meta.id.clone()),
        "新名",
        &scene_json("旧名"),
    )
    .unwrap();
    assert_eq!(renamed.name, "新名");
    let loaded = load_in_dir(dir.path(), &meta.id).unwrap();
    assert_eq!(name_from_scene_json(&loaded.data_json), "新名");
}

#[test]
fn invalid_ids_rejected() {
    let dir = TempDirGuard::new("arch-canvas");
    assert!(save_in_dir(dir.path(), Some("../x".into()), "n", &scene_json("n")).is_err());
    assert!(load_in_dir(dir.path(), "a/b").is_err());
    assert!(delete_in_dir(dir.path(), "a b").is_err());
    assert!(reveal_path_in_dir(dir.path(), "../etc").is_err());
}

#[test]
fn invalid_scene_json_rejected() {
    let dir = TempDirGuard::new("arch-canvas");
    assert!(save_in_dir(dir.path(), None, "n", "not json").is_err());
    assert!(save_in_dir(dir.path(), None, "n", "[1,2]").is_err());
}

#[test]
fn unreadable_index_does_not_replace_or_delete_an_existing_scene() {
    let dir = TempDirGuard::new("canvas-invalid-index");
    let root = dir.path();
    let meta = save_in_dir(root, None, "原稿", &scene_json("原稿")).unwrap();
    let file = canvas_file_path(root, &meta.id);
    let before = fs::read(&file).unwrap();
    fs::write(root.join(INDEX_FILE_NAME), "broken").unwrap();
    assert!(list_in_dir(root).is_err());
    assert!(save_in_dir(root, Some(meta.id.clone()), "新稿", &scene_json("新稿")).is_err());
    assert!(delete_in_dir(root, &meta.id).is_err());
    assert_eq!(fs::read(file).unwrap(), before);
    fs::remove_file(root.join(INDEX_FILE_NAME)).unwrap();
    assert_eq!(list_in_dir(root).unwrap()[0].name, "原稿");
}

#[cfg(unix)]
#[test]
fn scene_symlinks_are_never_loaded_or_indexed() {
    let temp = TempDirGuard::new("canvas-link");
    let source = temp.path().join("original");
    fs::write(&source, scene_json("原稿")).unwrap();
    std::os::unix::fs::symlink(&source, canvas_file_path(temp.path(), "link")).unwrap();
    assert!(list_in_dir(temp.path()).is_err());
    assert!(load_in_dir(temp.path(), "link").is_err());
    assert!(reveal_path_in_dir(temp.path(), "link").is_err());
    assert!(!temp.path().join(INDEX_FILE_NAME).exists());
}
