use super::*;
use crate::agent::db::KernelThreadBinding;
use crate::project::storage::Project;
use crate::test_util::TempDirGuard;
use std::fs;

#[test]
fn root_must_be_registered_and_chat_binding_must_remain_active() {
    let temp = TempDirGuard::new("workspace-access");
    let db = DispatcherDb::new(temp.path().join("jkbot.sqlite3")).unwrap();
    let data = db.data_root().unwrap();
    let project = data.join("repo");
    fs::create_dir(&project).unwrap();
    let path = project.to_str().unwrap();
    assert!(Workspace::authorize(&db, path).is_err());
    assert!(Workspace::authorize(&db, data.to_str().unwrap()).is_err());
    db.register_project(&Project {
        id: "p".into(),
        name: "repo".into(),
        path: path.into(),
        last_opened_at: 1,
    })
    .unwrap();
    assert!(Workspace::authorize(&db, path).is_ok());

    let session = ChatWorkspace::session_directory(&data, "session-a");
    fs::create_dir_all(&session).unwrap();
    let raw = session.to_str().unwrap();
    assert!(Workspace::authorize(&db, raw).is_err());
    db.upsert_kernel_thread_binding(&KernelThreadBinding {
        thread_id: "session-a".into(),
        kind: "chat".into(),
        category_id: "general".into(),
        project_id: String::new(),
        custom_title: None,
        cwd: String::new(),
        created_at: String::new(),
        updated_at: String::new(),
    })
    .unwrap();
    let root = Workspace::authorize(&db, raw).unwrap();
    assert_eq!(root.resolve(raw).unwrap(), session);
    assert!(root.entry(raw).is_err());
    db.delete_kernel_thread_binding("session-a").unwrap();
    assert!(Workspace::authorize(&db, raw).is_err());
}

#[test]
fn resolves_only_absolute_files_inside_root() {
    let temp = TempDirGuard::new("workspace-files");
    let root = Workspace(temp.path().canonicalize().unwrap());
    let file = root.0.join("a.txt");
    fs::write(&file, "text").unwrap();
    assert_eq!(root.file(file.to_str().unwrap()).unwrap(), file);
    assert!(root.resolve("a.txt").is_err());
    assert!(root.entry("relative").is_err());
    assert!(root
        .resolve(root.0.parent().unwrap().to_str().unwrap())
        .is_err());
    assert!(root.file(root.0.to_str().unwrap()).is_err());
}

#[cfg(unix)]
#[test]
fn external_directory_link_cannot_authorize_nested_files() {
    let temp = TempDirGuard::new("workspace-nested");
    let outside = TempDirGuard::new("workspace-unrelated");
    let root = Workspace(temp.path().canonicalize().unwrap());
    let link = root.0.join("linked");
    std::os::unix::fs::symlink(outside.path(), &link).unwrap();
    assert!(root.resolve(link.to_str().unwrap()).is_err());
    assert!(root.entry(link.join("new.txt").to_str().unwrap()).is_err());
    assert_eq!(root.entry(link.to_str().unwrap()).unwrap(), link);
}
