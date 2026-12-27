use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use crate::shared::path::managed_path;

use tauri::{AppHandle, Manager};

use super::{read_global_browser_config, BrowserLaunchOptions, BrowserProfileImportResult};

pub(super) fn workspace_for_session(
    db: &crate::agent::db::DispatcherDb,
    session_id: &str,
) -> Result<PathBuf, String> {
    let binding = db
        .get_kernel_thread_binding(session_id)
        .map_err(|error| error.to_string())?
        .ok_or_else(|| format!("浏览器所属会话不存在：{session_id}"))?;
    if binding.kind == "project" {
        return crate::project::registered_root(db, &binding.project_id)
            .map_err(|e| format!("{e:#}"));
    }
    let data = db.data_root().map_err(|e| format!("{e:#}"))?;
    managed_path(&data, &data.join("plain-chat-browser"))
}

pub(super) fn remove_session_profile(project_path: &Path, session_id: &str) -> Result<(), String> {
    let root = session_profile_root(project_path, session_id)?;
    match fs::remove_dir_all(&root) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!(
            "清理会话浏览器数据失败（{}）：{error}",
            root.display()
        )),
    }
}

fn session_profile_root(workspace: &Path, session_id: &str) -> Result<PathBuf, String> {
    if session_id.is_empty() || session_id.len() > 120 {
        return Err("浏览器会话标识必须为 1–120 字节".into());
    }
    // 可逆编码避免路径遍历，也避免不同标识清洗成相同目录。
    let segment = session_id
        .as_bytes()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let dir = workspace
        .join(".jkcodingagent/browser-profile/sessions")
        .join(segment);
    managed_path(workspace, &dir)
}

const IMPORT_DIR: &str = "imported-chrome";
const PROFILE_MARKER: &str = ".jkcodingagent-profile-name";

fn profile_child(root: &Path, name: &str) -> Result<PathBuf, String> {
    if name.is_empty()
        || name.trim() != name
        || name.contains(['/', '\\', '\0'])
        || Path::new(name).file_name().and_then(|n| n.to_str()) != Some(name)
    {
        return Err("Chrome 个人资料目录名无效，请重新导入".into());
    }
    let path = managed_path(root, &root.join(name))?;
    if !path.is_dir() {
        return Err(format!("Chrome 个人资料目录不存在：{}", path.display()));
    }
    Ok(path)
}

fn resolve_browser_profile_dir(
    base_dir: &Path,
    session_id: &str,
) -> Result<(PathBuf, Option<String>), String> {
    let session = session_profile_root(base_dir, session_id)?;
    let imported = managed_path(&session, &session.join(IMPORT_DIR))?;
    if !imported
        .try_exists()
        .map_err(|e| format!("无法检查登录态目录：{e}"))?
    {
        return Ok((managed_path(&session, &session.join("profile"))?, None));
    }
    let marker = managed_path(&imported, &imported.join(PROFILE_MARKER))?;
    if !marker.is_file() {
        return Err("登录态副本缺少个人资料标记，请重新导入".into());
    }
    let name = fs::read_to_string(marker).map_err(|e| format!("无法读取个人资料标记：{e}"))?;
    profile_child(&imported, &name)?;
    Ok((imported, Some(name)))
}

pub(super) fn load_launch_options(
    app: &AppHandle,
    session_id: &str,
) -> Result<BrowserLaunchOptions, String> {
    let (config, project_path) = {
        let dispatcher = app.state::<crate::agent::DispatcherState>();
        (
            read_global_browser_config(dispatcher.db())?,
            workspace_for_session(dispatcher.db(), session_id)?,
        )
    };
    let (user_data_dir, profile_directory) =
        resolve_browser_profile_dir(&project_path, session_id)?;
    Ok(BrowserLaunchOptions {
        user_data_dir,
        profile_directory,
        config,
    })
}

fn selected_chrome_profile_dir(selected: &Path) -> Result<(PathBuf, String), String> {
    let (root, name) = if selected.join("Local State").is_file() {
        (selected, "Default")
    } else {
        let parent = selected.parent().ok_or("无法定位 Chrome 用户数据根目录")?;
        let name = selected
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("无法识别 Chrome 个人资料目录名")?;
        (parent, name)
    };
    if !managed_path(root, &root.join("Local State"))?.is_file() {
        return Err("请选择 Chrome 个人资料目录（如 Default / Profile 1）或用户数据根目录".into());
    }
    Ok((profile_child(root, name)?, name.into()))
}

fn should_skip_profile_entry(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
        return false;
    };

    matches!(
        name,
        "SingletonLock"
            | "SingletonSocket"
            | "SingletonCookie"
            | "Crashpad"
            | "BrowserMetrics"
            | "ShaderCache"
            | "GrShaderCache"
            | "GraphiteDawnCache"
            | "Cache"
            | "Code Cache"
            | "GPUCache"
    )
}

fn require_chrome_closed(root: &Path) -> Result<(), String> {
    for name in ["SingletonLock", "SingletonSocket", "SingletonCookie"] {
        // SingletonLock 本身可能是指向主机名和 PID 的悬空链接。
        match fs::symlink_metadata(root.join(name)) {
            Ok(_) => return Err(format!("检测到 {name}，请完全退出 Chrome 后再导入")),
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(format!("检查 Chrome 锁文件失败：{e}")),
        }
    }
    Ok(())
}

fn copy_dir_recursive(source: &Path, target: &Path) -> Result<(), String> {
    fs::create_dir_all(target)
        .map_err(|error| format!("创建目标目录失败（{}）：{error}", target.display()))?;
    for entry in fs::read_dir(source)
        .map_err(|error| format!("读取目录失败（{}）：{error}", source.display()))?
    {
        let entry = entry.map_err(|error| format!("读取目录项失败：{error}"))?;
        let source_path = entry.path();
        if should_skip_profile_entry(&source_path) {
            continue;
        }
        let target_path = target.join(entry.file_name());
        let file_type = entry
            .file_type()
            .map_err(|error| format!("读取文件类型失败（{}）：{error}", source_path.display()))?;
        if file_type.is_dir() {
            copy_dir_recursive(&source_path, &target_path)?;
        } else if file_type.is_file() {
            fs::copy(&source_path, &target_path).map_err(|error| {
                format!(
                    "复制文件失败（{} → {}）：{error}",
                    source_path.display(),
                    target_path.display()
                )
            })?;
        }
    }
    Ok(())
}

pub(super) fn import_chrome_profile_blocking(
    project_path: PathBuf,
    chrome_profile_path: PathBuf,
    session_id: &str,
) -> Result<BrowserProfileImportResult, String> {
    let (source_profile, profile_name) = selected_chrome_profile_dir(&chrome_profile_path)?;
    let source_root = source_profile
        .parent()
        .ok_or_else(|| "无法定位 Chrome 用户数据根目录".to_string())?;

    require_chrome_closed(source_root)?;
    let base = session_profile_root(&project_path, session_id)?;
    let target_root = managed_path(&base, &base.join(IMPORT_DIR))?;
    if target_root
        .try_exists()
        .map_err(|e| format!("检查登录态副本失败：{e}"))?
        && !target_root.is_dir()
    {
        return Err(format!("登录态目录被文件占用：{}", target_root.display()));
    }
    if base.starts_with(&source_profile) || source_profile.starts_with(&base) {
        return Err("不能将会话浏览器目录作为导入来源".into());
    }

    fs::create_dir_all(&base).map_err(|e| format!("创建会话浏览器目录失败：{e}"))?;
    let staging = base.join(format!("import-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&staging).map_err(|e| format!("创建登录态临时目录失败：{e}"))?;
    let result = (|| {
        let local_state = source_root.join("Local State");
        fs::copy(&local_state, staging.join("Local State"))
            .map_err(|e| format!("复制 Chrome 本地配置失败：{e}"))?;
        copy_dir_recursive(&source_profile, &staging.join(&profile_name))?;
        fs::write(staging.join(PROFILE_MARKER), &profile_name)
            .map_err(|e| format!("写入登录态标记失败：{e}"))?;
        require_chrome_closed(source_root)?;
        replace_profile(&staging, &target_root)
    })();
    if let Err(error) = result {
        match fs::remove_dir_all(&staging) {
            Ok(()) => {}
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(format!("{error}。清理临时副本失败：{e}")),
        }
        return Err(error);
    }

    Ok(BrowserProfileImportResult {
        profile_name,
        target_path: target_root.to_string_lossy().to_string(),
    })
}

/// 同目录换名，启用失败时仍能返回上一份登录态。
fn replace_profile(staging: &Path, target: &Path) -> Result<(), String> {
    let backup = target.with_file_name(format!("previous-{}", uuid::Uuid::new_v4()));
    let had_profile = match fs::rename(target, &backup) {
        Ok(()) => true,
        Err(e) if e.kind() == ErrorKind::NotFound => false,
        Err(e) => return Err(format!("保留旧登录态副本失败：{e}")),
    };
    if let Err(error) = fs::rename(staging, target) {
        if had_profile {
            fs::rename(&backup, target).map_err(|e| {
                format!(
                    "启用新副本失败：{error}。还原失败：{e}。旧副本位于 {}",
                    backup.display()
                )
            })?;
        }
        return Err(format!("启用新登录态副本失败：{error}"));
    }
    if had_profile {
        fs::remove_dir_all(&backup)
            .map_err(|e| format!("登录态已更新，但无法清理旧副本 {}：{e}", backup.display()))?;
    }
    Ok(())
}

pub(super) fn chrome_user_data_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();

    if let Some(home) = dirs::home_dir() {
        #[cfg(target_os = "macos")]
        {
            let app_support = home.join("Library").join("Application Support");
            roots.push(app_support.join("Google").join("Chrome"));
            roots.push(app_support.join("Google").join("Chrome Canary"));
            roots.push(app_support.join("Chromium"));
        }

        #[cfg(target_os = "linux")]
        {
            let config = home.join(".config");
            roots.push(config.join("google-chrome"));
            roots.push(config.join("google-chrome-beta"));
            roots.push(config.join("google-chrome-unstable"));
            roots.push(config.join("chromium"));
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            let local_app_data = PathBuf::from(local_app_data);
            roots.push(
                local_app_data
                    .join("Google")
                    .join("Chrome")
                    .join("User Data"),
            );
            roots.push(
                local_app_data
                    .join("Google")
                    .join("Chrome SxS")
                    .join("User Data"),
            );
            roots.push(local_app_data.join("Chromium").join("User Data"));
        }
    }

    roots
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_profiles_are_stable_and_collision_free_for_path_characters() {
        let temp = crate::test_util::TempDirGuard::new("browser-session-profiles");
        let a = resolve_browser_profile_dir(temp.path(), "a/b").unwrap().0;
        let b = resolve_browser_profile_dir(temp.path(), "a-b").unwrap().0;
        assert_ne!(a, b);
        assert_eq!(
            a,
            resolve_browser_profile_dir(temp.path(), "a/b").unwrap().0
        );
        assert!(a.starts_with(temp.path().canonicalize().unwrap()));
    }

    #[cfg(unix)]
    #[test]
    fn redirected_browser_root_cannot_be_loaded_or_removed() {
        let temp = crate::test_util::TempDirGuard::new("browser-root-redirect");
        let other = temp.path().join("unrelated");
        std::fs::create_dir(&other).unwrap();
        std::os::unix::fs::symlink(&other, temp.path().join(".jkcodingagent")).unwrap();
        assert!(resolve_browser_profile_dir(temp.path(), "a").is_err());
        assert!(remove_session_profile(temp.path(), "a").is_err());
        assert!(other.is_dir());
    }

    #[test]
    fn imported_profile_marker_must_name_one_existing_child() {
        let temp = crate::test_util::TempDirGuard::new("browser-marker");
        let base = session_profile_root(temp.path(), "session").unwrap();
        let imported = base.join(IMPORT_DIR);
        fs::create_dir_all(imported.join("Profile 1")).unwrap();
        for name in [
            "",
            ".",
            "..",
            "../elsewhere",
            "/tmp",
            "x\\y",
            "Profile 1/.",
            "missing",
        ] {
            fs::write(imported.join(PROFILE_MARKER), name).unwrap();
            assert!(
                resolve_browser_profile_dir(temp.path(), "session").is_err(),
                "{name}"
            );
        }
        fs::write(imported.join(PROFILE_MARKER), "Profile 1").unwrap();
        assert_eq!(
            resolve_browser_profile_dir(temp.path(), "session")
                .unwrap()
                .1
                .as_deref(),
            Some("Profile 1")
        );
    }

    #[cfg(unix)]
    #[test]
    fn dangling_lock_and_redirected_profile_are_rejected() {
        use std::os::unix::fs::symlink;
        let temp = crate::test_util::TempDirGuard::new("browser-lock");
        let root = temp.path();
        symlink("host-123", root.join("SingletonLock")).unwrap();
        assert!(require_chrome_closed(root).is_err());
        fs::write(root.join("Local State"), "{}").unwrap();
        fs::create_dir(root.join("another")).unwrap();
        symlink("another", root.join("Default")).unwrap();
        assert!(selected_chrome_profile_dir(root).is_err());
    }

    #[test]
    fn failed_activation_retains_previous_copy() {
        let temp = crate::test_util::TempDirGuard::new("browser-restore");
        let old = temp.path().join("old");
        fs::create_dir(&old).unwrap();
        fs::write(old.join(PROFILE_MARKER), "First").unwrap();
        let new = temp.path().join("new");
        assert!(replace_profile(&new, &old).is_err());
        assert_eq!(
            fs::read_to_string(old.join(PROFILE_MARKER)).unwrap(),
            "First"
        );
        fs::create_dir(&new).unwrap();
        fs::write(new.join(PROFILE_MARKER), "Second").unwrap();
        replace_profile(&new, &old).unwrap();
        assert_eq!(
            fs::read_to_string(old.join(PROFILE_MARKER)).unwrap(),
            "Second"
        );
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
    }

    #[test]
    fn imported_login_profiles_are_not_shared_between_sessions() {
        let temp = crate::test_util::TempDirGuard::new("browser-profile-import");
        let chrome = temp.path().join("chrome");
        fs::create_dir_all(chrome.join("Default")).unwrap();
        fs::write(chrome.join("Local State"), "{}").unwrap();
        fs::write(chrome.join("Default/Preferences"), "{}").unwrap();
        let project = temp.path().join("project");
        let a =
            import_chrome_profile_blocking(project.clone(), chrome.clone(), "session-a").unwrap();
        let b = import_chrome_profile_blocking(project.clone(), chrome, "session-b").unwrap();
        assert_ne!(a.target_path, b.target_path);
        let base = project;
        assert_eq!(
            resolve_browser_profile_dir(&base, "session-a").unwrap().0,
            PathBuf::from(a.target_path)
        );
        assert_eq!(
            resolve_browser_profile_dir(&base, "session-b").unwrap().0,
            PathBuf::from(b.target_path)
        );
    }
}
