//! 普通聊天 Python 执行继承当前分类目录；项目会话保留原有运行方式。

use super::*;
use crate::shared::resources::{acquire_directories, DirectoryLease};

/// 同步数据库与目录访问；调用方必须放入 spawn_blocking。
pub(super) fn resolve_chat_workspace(
    db: &DispatcherDb,
    root_dir: &Path,
    session_id: &str,
) -> Result<Option<ChatWorkspace>> {
    let Some(directories) = db.chat_python_directories(session_id)? else {
        return Ok(None);
    };
    ChatWorkspace::resolve(root_dir, session_id, &directories)
        .map(Some)
        .context("解析聊天 Python 执行目录失败")
}

/// 获得租约后再确认目标，避免排队期间被删会话/清空消息后重建运行文件。
pub(super) fn prepare_current_run_paths(
    db: &DispatcherDb,
    root_dir: &Path,
    record: &PythonCodeRunRecord,
    workspace: Option<&ChatWorkspace>,
) -> Result<RunPaths> {
    if !db.python_code_run_is_current(record)? {
        anyhow::bail!("Python 执行目标已被清理或替换：会话、消息或运行记录已失效，未启动执行");
    }
    prepare_paths(root_dir, &record.run_id, workspace)
}

pub(super) async fn acquire_chat_workspace(
    workspace: Option<&ChatWorkspace>,
    mut stop_rx: watch::Receiver<bool>,
) -> Result<Option<DirectoryLease>> {
    let Some(workspace) = workspace else {
        return Ok(None);
    };
    let paths = std::iter::once(&workspace.session_root)
        .chain(&workspace.project_roots)
        .cloned()
        .collect();
    tokio::select! {
        biased;
        _ = stop_rx.wait_for(|stop|*stop) => anyhow::bail!("Python 执行已取消，尚未取得目录写入权限"),
        lease = acquire_directories(paths,Duration::from_secs(60))=>lease.map(Some).map_err(anyhow::Error::msg)
    }
}
