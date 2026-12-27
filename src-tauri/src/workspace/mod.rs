//! 桌面文件命令只接受项目注册表或普通聊天绑定中的根目录。

pub(crate) mod copy;
pub(crate) mod fs;
pub(crate) mod rope;
pub(crate) use rope::RopeManager;

use std::path::{Path, PathBuf};

use anyhow::{ensure, Context, Result};

use crate::agent::{chat_workspace::ChatWorkspace, db::DispatcherDb, DispatcherState};
use crate::shared::error::{CommandResult, IntoCommandResult};
use crate::shared::path::managed_path;

struct Workspace(PathBuf);

impl Workspace {
    fn authorize(db: &DispatcherDb, raw: &str) -> Result<Self> {
        let root = crate::project::directory(raw)?;
        if db.has_project_path(raw)? {
            return Ok(Self(root));
        }
        let data = db.data_root()?;
        let id = root
            .file_name()
            .and_then(|part| part.to_str())
            .context("未登记的工作区")?;
        let session = ChatWorkspace::session_directory(&data, id);
        ensure!(
            root == managed_path(&data, &session).map_err(anyhow::Error::msg)?
                && db
                    .get_kernel_thread_binding(id)?
                    .is_some_and(|t| t.kind == "chat"),
            "目录不属于已登记项目或有效聊天会话"
        );
        Ok(Self(root))
    }

    /// 读取和编辑使用规范路径，仅允许指向工作区内的实体。
    fn resolve(&self, raw: &str) -> Result<PathBuf> {
        let path = Path::new(raw);
        ensure!(path.is_absolute(), "路径必须是绝对路径");
        let resolved = path
            .canonicalize()
            .with_context(|| format!("解析路径失败（{raw}）"))?;
        ensure!(resolved.starts_with(&self.0), "路径不在允许目录内");
        Ok(resolved)
    }

    /// 移动、删除只解析父目录。末级符号链接是操作对象，不能改动链接指向的内容。
    fn entry(&self, raw: &str) -> Result<PathBuf> {
        let path = Path::new(raw);
        ensure!(path.is_absolute(), "路径必须是绝对路径");
        let name = path.file_name().context("无效的文件名")?;
        let parent = path
            .parent()
            .context("路径缺少父目录")?
            .canonicalize()
            .with_context(|| format!("解析父目录失败（{raw}）"))?;
        ensure!(
            parent.starts_with(&self.0),
            "不能修改工作区根目录或外部文件"
        );
        Ok(parent.join(name))
    }

    fn file(&self, raw: &str) -> Result<PathBuf> {
        let path = self.resolve(raw)?;
        ensure!(path.is_file(), "只能打开普通文件（{raw}）");
        Ok(path)
    }
}

async fn in_workspace<T: Send + 'static>(
    state: &DispatcherState,
    root: String,
    work: impl FnOnce(Workspace) -> Result<T> + Send + 'static,
) -> CommandResult<T> {
    let db = state.db().clone();
    tokio::task::spawn_blocking(move || work(Workspace::authorize(&db, &root)?))
        .await
        .context("后台文件任务失败")
        .and_then(|result| result)
        .into_command_result()
}

#[cfg(test)]
mod tests;
