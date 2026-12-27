mod config;
pub(crate) mod storage;

pub(crate) use config::commit_prompt;

use std::path::{Path, PathBuf};

use crate::agent::db::DispatcherDb;
use anyhow::{ensure, Context, Result};

/// 新项目由系统目录选择器登记规范路径。旧版 macOS 可能将 /private/var 等保存为 /var。
pub(crate) fn directory(raw: &str) -> Result<PathBuf> {
    let path = Path::new(raw);
    ensure!(path.is_absolute(), "目录必须是绝对路径");
    let root = path
        .canonicalize()
        .with_context(|| format!("无法访问目录（{raw}）"))?;
    ensure!(root.is_dir(), "路径不是目录：{raw}");
    let direct = root == path;
    #[cfg(target_os = "macos")]
    let direct = direct
        || (["/tmp", "/var", "/etc"]
            .iter()
            .any(|base| path.starts_with(base))
            && root == Path::new("/private").join(path.strip_prefix("/")?));
    ensure!(direct, "目录被重定向，请重新选择：{raw}");
    Ok(root)
}

/// 已绑定项目的操作只接受项目 ID，工作区来自宿主注册表。
pub(crate) fn registered_root(db: &DispatcherDb, id: &str) -> Result<PathBuf> {
    let project = db
        .find_project(id)?
        .with_context(|| format!("找不到已登记的项目：{id}"))?;
    directory(&project.path)
}
