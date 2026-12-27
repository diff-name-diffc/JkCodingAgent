//! 普通聊天的会话文件。浏览和上传都要求有效的普通聊天绑定。

use super::*;
use crate::agent::chat_workspace::{ensure_workspace, ChatWorkspace};
use crate::shared::path::managed_path;
use crate::shared::resources::acquire_directories;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// 上传大小上限：IPC 经 base64 字符串传输，过大既慢又占内存。
const MAX_UPLOAD_BYTES: usize = 32 * 1024 * 1024;

/// 文件名长度上限（字节）：文件系统 NAME_MAX 常见 255，留余量给冲突后缀。
const MAX_FILE_NAME_BYTES: usize = 200;

/// 等待会话目录写租约的上限：Python/长命令运行期间目录被占，超时明确报错。
const LEASE_WAIT_SECS: u64 = 10;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatUploadFileResult {
    /// 落盘后的绝对路径（canonical），供消息引用与文件工具读取。
    pub path: String,
}

fn require_chat_session(db: &DispatcherDb, session_id: &str) -> Result<(), String> {
    let binding = db
        .get_kernel_thread_binding(session_id)
        .map_err(|error| format_anyhow_error(&error))?
        .ok_or_else(|| "会话不存在或已删除".to_string())?;
    if binding.kind != "chat" {
        return Err("仅普通聊天会话可访问会话临时目录".to_string());
    }
    Ok(())
}

/// 返回已创建的会话根。未上传文件时允许目录不存在，其余文件系统错误向上传递。
#[tauri::command]
pub async fn chat_session_directory(
    state: tauri::State<'_, DispatcherState>,
    session_id: String,
) -> Result<Option<String>, String> {
    let db = state.db().clone();
    let app_root = state.agent_config().root_dir;
    tokio::task::spawn_blocking(move || {
        require_chat_session(&db, &session_id)?;
        let root = ChatWorkspace::session_directory(&app_root, &session_id);
        existing_directory(&managed_path(&app_root, &root)?)
            .map(|dir| dir.map(|path| path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|error| format!("读取会话目录失败：{error}"))?
}

fn existing_directory(root: &Path) -> Result<Option<PathBuf>, String> {
    match root.symlink_metadata() {
        Ok(meta) if meta.is_dir() => root
            .canonicalize()
            .map(Some)
            .map_err(|error| format!("解析会话临时目录失败：{error}")),
        Ok(_) => Err("会话临时目录不是普通目录".to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("读取会话临时目录失败：{error}")),
    }
}

/// 上传文件到普通聊天会话临时目录（回形针选择器的非图片文件走这里；
/// 图片仍走 chat_images 管线）。
#[tauri::command]
pub async fn chat_upload_file(
    state: tauri::State<'_, DispatcherState>,
    workspace_id: String,
    file_name: String,
    data_base64: String,
) -> Result<ChatUploadFileResult, String> {
    let db = state.db().clone();
    let app_root = state.agent_config().root_dir;
    chat_upload_file_impl(db, app_root, workspace_id, file_name, data_base64).await
}

async fn chat_upload_file_impl(
    db: DispatcherDb,
    app_root: PathBuf,
    workspace_id: String,
    file_name: String,
    data_base64: String,
) -> Result<ChatUploadFileResult, String> {
    let file_name = sanitize_file_name(&file_name)?;
    let session_root = ChatWorkspace::session_directory(&app_root, &workspace_id);
    let (bytes, app_root, session_root, lease_root) = tokio::task::spawn_blocking(move || {
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(&data_base64)
            .map_err(|error| format!("上传文件内容解码失败：{error}"))?;
        if bytes.len() > MAX_UPLOAD_BYTES {
            return Err(format!(
                "上传文件超过大小上限（{} MB），当前约 {} MB",
                MAX_UPLOAD_BYTES / (1024 * 1024),
                bytes.len().div_ceil(1024 * 1024)
            ));
        }
        let lease_root = managed_path(&app_root, &session_root)?;
        Ok((bytes, app_root, session_root, lease_root))
    })
    .await
    .map_err(|error| format!("准备上传文件失败：{error}"))??;
    let lease = acquire_directories(vec![lease_root], Duration::from_secs(LEASE_WAIT_SECS)).await?;
    tokio::task::spawn_blocking(move || {
        // 租约护住整个写入；目录创建放在确认会话仍存在之后。
        let _lease_guard = lease;
        require_chat_session(&db, &workspace_id)?;
        let root = ensure_workspace(&app_root, &session_root)?;
        let target = write_upload(&root, &file_name, &bytes)?;
        Ok(ChatUploadFileResult {
            path: target.to_string_lossy().into_owned(),
        })
    })
    .await
    .map_err(|error| format!("上传文件任务失败：{error}"))?
}

/// 只保留文件名本身（剥掉任何路径成分）：路径穿越形态（`../x`、绝对路径）
/// 收敛为最终文件名；空名、过长名与控制字符拒绝。
fn sanitize_file_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("上传文件名为空".to_string());
    }
    let name = Path::new(trimmed)
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "上传文件名无效".to_string())?;
    // 浏览器 File.name 本就不含分隔符；反斜杠在 unix 上不是分隔符，这里一并剥掉。
    let name = name.rsplit('\\').next().unwrap_or(name).to_string();
    if name.is_empty() || name == "." || name == ".." {
        return Err("上传文件名无效".to_string());
    }
    if name.len() > MAX_FILE_NAME_BYTES {
        return Err(format!("上传文件名过长（上限 {MAX_FILE_NAME_BYTES} 字节）"));
    }
    if name.bytes().any(|b| b.is_ascii_control()) {
        return Err("上传文件名含非法控制字符".to_string());
    }
    Ok(name)
}

/// 同名冲突时不覆盖既有文件，在最后一个扩展名前加 `-2`、`-3`… 递增。
fn write_upload(directory: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    use std::io::Write;
    let path = Path::new(name);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or("无效的文件名")?;
    let extension = &name[stem.len()..];
    for index in 1..1000 {
        let next = if index == 1 {
            directory.join(name)
        } else {
            directory.join(format!("{stem}-{index}{extension}"))
        };
        // 原子占用目标，包含断开的符号链接也按重名处理。
        let mut file = match std::fs::File::create_new(&next) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("创建上传文件失败：{error}")),
        };
        if let Err(error) = file.write_all(bytes) {
            drop(file);
            std::fs::remove_file(&next)
                .map_err(|cleanup| format!("写入上传文件失败：{error}，清理失败：{cleanup}"))?;
            return Err(format!("写入上传文件失败：{error}"));
        }
        return Ok(next);
    }
    Err("会话临时目录内同名上传文件过多，请更换文件名或先清理会话".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    fn encoded(bytes: &[u8]) -> String {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    fn bind_thread(db: &DispatcherDb, id: &str, kind: &str, project_id: &str) -> String {
        db.upsert_kernel_thread_binding(&crate::agent::db::KernelThreadBinding {
            thread_id: id.to_string(),
            kind: kind.to_string(),
            category_id: if kind == "chat" {
                "tech".to_string()
            } else {
                String::new()
            },
            project_id: project_id.to_string(),
            custom_title: None,
            cwd: String::new(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        })
        .unwrap();
        id.to_string()
    }

    #[test]
    fn only_existing_chat_directories_are_exposed() {
        let guard = TempDirGuard::new("chat-session-root");
        let db = DispatcherDb::new(guard.path().join("test.sqlite3")).unwrap();
        let id = bind_thread(&db, "chat-1", "chat", "");
        require_chat_session(&db, &id).unwrap();
        assert!(require_chat_session(&db, "missing").is_err());
        let project = bind_thread(&db, "project-1", "project", "p1");
        assert!(require_chat_session(&db, &project).is_err());
        let root = ChatWorkspace::session_directory(guard.path(), &id);
        assert!(existing_directory(&root).unwrap().is_none());
        std::fs::create_dir_all(&root).unwrap();
        assert_eq!(
            existing_directory(&root).unwrap(),
            Some(root.canonicalize().unwrap())
        );
        let file = root.join("file");
        std::fs::write(&file, b"x").unwrap();
        assert!(existing_directory(&file).is_err());
        #[cfg(unix)]
        {
            let link = root.join("link");
            std::os::unix::fs::symlink(guard.path(), &link).unwrap();
            assert!(existing_directory(&link).is_err());
        }
    }

    #[tokio::test]
    async fn uploads_into_session_directory_and_reports_canonical_path() {
        let guard = TempDirGuard::new("chat-upload-basic");
        let app_root = guard.path().join("app");
        let db = DispatcherDb::new(guard.path().join("test.sqlite3")).unwrap();
        let session_id = bind_thread(&db, "chat-1", "chat", "");

        let result = chat_upload_file_impl(
            db.clone(),
            app_root.clone(),
            session_id.clone(),
            "report.pdf".to_string(),
            encoded(b"%PDF-1.4 hello"),
        )
        .await
        .unwrap();

        let expected_dir = ChatWorkspace::session_directory(&app_root, &session_id)
            .canonicalize()
            .unwrap();
        assert_eq!(Path::new(&result.path), expected_dir.join("report.pdf"));
        let written = std::fs::read(&result.path).unwrap();
        assert_eq!(written, b"%PDF-1.4 hello");
    }

    #[tokio::test]
    async fn rejects_missing_session_and_project_sessions() {
        let guard = TempDirGuard::new("chat-upload-gating");
        let app_root = guard.path().join("app");
        let db = DispatcherDb::new(guard.path().join("test.sqlite3")).unwrap();

        let missing = chat_upload_file_impl(
            db.clone(),
            app_root.clone(),
            "no-such-session".to_string(),
            "a.txt".to_string(),
            encoded(b"x"),
        )
        .await
        .unwrap_err();
        assert!(missing.contains("会话不存在"), "{missing}");

        let project_id = bind_thread(&db, "proj-s1", "project", "proj-1");
        let wrong_kind = chat_upload_file_impl(
            db.clone(),
            app_root.clone(),
            project_id.clone(),
            "a.txt".to_string(),
            encoded(b"x"),
        )
        .await
        .unwrap_err();
        assert!(wrong_kind.contains("仅普通聊天"), "{wrong_kind}");
        // 非普通聊天会话不得留下会话临时目录。
        assert!(!ChatWorkspace::session_directory(&app_root, &project_id).exists());
    }

    #[tokio::test]
    async fn oversize_uploads_are_rejected_before_touching_disk() {
        let guard = TempDirGuard::new("chat-upload-oversize");
        let app_root = guard.path().join("app");
        let db = DispatcherDb::new(guard.path().join("test.sqlite3")).unwrap();
        let session_id = bind_thread(&db, "chat-oversize", "chat", "");

        let payload = vec![0u8; MAX_UPLOAD_BYTES + 1];
        let error = chat_upload_file_impl(
            db,
            app_root.clone(),
            session_id.clone(),
            "big.bin".to_string(),
            encoded(&payload),
        )
        .await
        .unwrap_err();
        assert!(error.contains("大小上限"), "{error}");
        assert!(!ChatWorkspace::session_directory(&app_root, &session_id).exists());
    }

    // 真实时钟：spawn_blocking 的落盘线程不参与 paused 时钟的自动推进，
    // 暂停时钟会让等待 JoinHandle 的 timeout 被瞬间推到期。
    #[tokio::test]
    async fn concurrent_lease_holder_defers_upload_until_released() {
        let guard = TempDirGuard::new("chat-upload-lease");
        let app_root = guard.path().join("app");
        let db = DispatcherDb::new(guard.path().join("test.sqlite3")).unwrap();
        let session_id = bind_thread(&db, "chat-lease", "chat", "");
        let session_root = ChatWorkspace::session_directory(&app_root, &session_id);
        std::fs::create_dir_all(&session_root).unwrap();
        let canonical = session_root.canonicalize().unwrap();

        let holder = acquire_directories(vec![canonical.clone()], Duration::from_secs(60))
            .await
            .unwrap();
        let mut upload = tokio::spawn(chat_upload_file_impl(
            db,
            app_root,
            session_id.clone(),
            "report.pdf".to_string(),
            encoded(b"data"),
        ));
        // 持租约期间上传不落盘；释放后排队写入完成（不因短暂占用直接失败）。
        assert!(
            tokio::time::timeout(Duration::from_millis(200), &mut upload)
                .await
                .is_err()
        );
        assert!(!canonical.join("report.pdf").exists());
        drop(holder);
        let result = tokio::time::timeout(Duration::from_secs(5), upload)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert_eq!(std::fs::read(&result.path).unwrap(), b"data");
    }

    #[test]
    fn sanitize_strips_path_components_and_rejects_bad_names() {
        assert_eq!(sanitize_file_name("../etc/passwd").unwrap(), "passwd");
        assert_eq!(sanitize_file_name("/abs/path/a.txt").unwrap(), "a.txt");
        assert_eq!(sanitize_file_name("C:\\dir\\win.txt").unwrap(), "win.txt");
        assert_eq!(sanitize_file_name("  spaced.txt ").unwrap(), "spaced.txt");
        assert_eq!(sanitize_file_name(".env").unwrap(), ".env");
        assert!(sanitize_file_name("   ").is_err());
        assert!(sanitize_file_name("..").is_err());
        assert!(sanitize_file_name(&"a".repeat(MAX_FILE_NAME_BYTES + 1)).is_err());
        assert!(sanitize_file_name("bad\nname").is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn upload_rejects_redirected_parent_and_skips_broken_links() {
        let guard = TempDirGuard::new("chat-upload-link");
        let root = guard.path();
        let db = DispatcherDb::new(root.join("test.sqlite3")).unwrap();
        let id = bind_thread(&db, "thread", "chat", "");
        let other = root.join("other");
        std::fs::create_dir(&other).unwrap();
        std::os::unix::fs::symlink(&other, root.join("plain-chat-browser")).unwrap();
        let err = chat_upload_file_impl(
            db,
            root.to_owned(),
            id,
            "item".to_owned(),
            encoded(b"hello"),
        )
        .await
        .unwrap_err();
        assert!(err.contains("重定向"), "{err}");
        assert!(!other.join("thread").exists());
        let target = other.join("secret");
        std::os::unix::fs::symlink(&target, root.join("item")).unwrap();
        assert_eq!(
            write_upload(root, "item", b"hello").unwrap(),
            root.join("item-2")
        );
        assert!(!target.exists());
    }

    #[test]
    fn dedupe_appends_counter_before_extension_without_overwriting() {
        let guard = TempDirGuard::new("chat-upload-dedupe");
        let dir = guard.path();
        std::fs::write(dir.join("report.pdf"), b"first").unwrap();
        std::fs::write(dir.join("report-2.pdf"), b"second").unwrap();
        std::fs::write(dir.join(".env"), b"secret").unwrap();

        let target = write_upload(dir, "report.pdf", b"third").unwrap();
        assert_eq!(target, dir.join("report-3.pdf"));
        assert_eq!(std::fs::read(&target).unwrap(), b"third");
        assert_eq!(std::fs::read(dir.join("report.pdf")).unwrap(), b"first");

        let dotfile = write_upload(dir, ".env", b"data").unwrap();
        assert_eq!(dotfile, dir.join(".env-2"));

        let plain = write_upload(dir, "noext", b"data").unwrap();
        assert_eq!(plain, dir.join("noext"));
    }
}
