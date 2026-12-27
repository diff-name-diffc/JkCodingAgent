//! 普通聊天的目录快照：分类共享工程目录与会话独立临时目录。

use std::path::{Path, PathBuf};

use crate::shared::path::managed_path;

/// 会话级工作区目录名（仅保留字母数字、`-`、`_`，其余折叠为 `_`）。
pub(crate) fn session_workspace_dir_name(session_id: &str) -> String {
    let mut out = String::with_capacity(session_id.len());
    for ch in session_id.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() {
        "default".to_string()
    } else {
        out
    }
}

pub(crate) fn ensure_workspace(app_root: &Path, dir: &Path) -> Result<PathBuf, String> {
    let expected = managed_path(app_root, dir)?;
    std::fs::create_dir_all(&expected).map_err(|e| format!("创建会话目录失败：{e}"))?;
    Ok(expected)
}

#[derive(Clone, Debug)]
pub(crate) struct ChatWorkspace {
    pub session_root: PathBuf,
    pub project_roots: Vec<PathBuf>,
}

impl ChatWorkspace {
    pub(crate) fn session_directory(app_root: &Path, session_id: &str) -> PathBuf {
        app_root
            .join("plain-chat-browser")
            .join(session_workspace_dir_name(session_id))
    }

    pub(crate) fn resolve(
        root: &Path,
        session_id: &str,
        directories: &[String],
    ) -> anyhow::Result<Self> {
        let project_roots =
            crate::agent::chat_directories::normalize_project_directories(directories)?;
        Ok(Self {
            session_root: managed_path(root, &Self::session_directory(root, session_id))
                .map_err(anyhow::Error::msg)?,
            project_roots,
        })
    }
}
