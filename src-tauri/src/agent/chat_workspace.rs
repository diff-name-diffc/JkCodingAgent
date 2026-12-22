//! 普通聊天的目录快照：分类共享工程目录与会话独立临时目录。

use std::path::{Path, PathBuf};

use crate::shared::path::canonicalize_existing_prefix;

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

    pub(crate) fn resolve(session_root: &Path, directories: &[String]) -> anyhow::Result<Self> {
        let project_roots =
            crate::agent::chat_directories::normalize_project_directories(directories)?;
        Ok(Self {
            session_root: canonicalize_existing_prefix(session_root).map_err(anyhow::Error::msg)?,
            project_roots,
        })
    }
}
