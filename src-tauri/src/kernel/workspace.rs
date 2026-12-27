//! 线程工作目录来自创建时的绑定。分类可迁移，内核 cwd 在同一线程中不会改变。

use std::path::Path;

use crate::agent::db::{DispatcherDb, KernelThreadBinding};
use crate::agent::DispatcherState;

use super::KernelManager;

/// 路径通过通用工作区校验后，还必须属于本次绑定的项目。
pub(super) fn check_project(
    db: &DispatcherDb,
    project_id: &str,
    canonical: &Path,
) -> Result<(), String> {
    let project = db
        .find_project(project_id)
        .map_err(|e| format!("读取已注册项目失败：{e:#}"))?
        .ok_or_else(|| format!("找不到已注册项目：{project_id}"))?;
    let registered = Path::new(&project.path)
        .canonicalize()
        .map_err(|e| format!("项目目录不可访问：{e}"))?;
    if registered != canonical || !registered.is_dir() {
        return Err("会话目录与已注册项目不匹配".to_string());
    }
    Ok(())
}

pub(super) async fn load_binding(
    state: &DispatcherState,
    kernel: &KernelManager,
    thread_id: &str,
) -> Result<KernelThreadBinding, String> {
    let db = state.db().clone();
    let tid = thread_id.to_string();
    let mut binding = tokio::task::spawn_blocking(move || db.get_kernel_thread_binding(&tid))
        .await
        .map_err(|e| format!("读取线程绑定任务失败：{e}"))?
        .map_err(|e| format!("读取线程绑定失败：{e:#}"))?
        .ok_or_else(|| "线程缺少本地工作区绑定，请检查会话是否已删除".to_string())?;

    // 旧版移动分类可能产生空 cwd。仅这类记录需要回源，避免每回合读取整份历史。
    let missing_cwd = binding.cwd.is_empty();
    if missing_cwd {
        let (mut client, _) = kernel.ensure_client().await?;
        binding.cwd = kernel
            .grpc()
            .thread_page(&mut client, thread_id.to_string(), 1, String::new())
            .await?
            .origin
            .map(|origin| origin.cwd)
            .filter(|cwd| !cwd.is_empty())
            .ok_or_else(|| "线程缺少工作目录".to_string())?;
    }
    let db = state.db().clone();
    let root = state.agent_config().root_dir;
    tokio::task::spawn_blocking(move || {
        check_thread_cwd(&db, &root, &binding)?;
        if missing_cwd {
            db.backfill_thread_cwd(&binding.thread_id, &binding.cwd)
                .map_err(|e| format!("补全旧线程工作目录失败：{e:#}"))?;
        }
        Ok(binding)
    })
    .await
    .map_err(|e| format!("校验线程目录任务失败：{e}"))?
}

fn check_thread_cwd(
    db: &DispatcherDb,
    root: &Path,
    binding: &KernelThreadBinding,
) -> Result<(), String> {
    let cwd = Path::new(&binding.cwd)
        .canonicalize()
        .map_err(|e| format!("线程工作目录不可访问：{e}"))?;
    let parent = match binding.kind.as_str() {
        "project" => return check_project(db, &binding.project_id, &cwd),
        "chat" => "chat-workspaces",
        "architecture" => "architecture-workspaces",
        other => return Err(format!("未知线程类型：{other}")),
    };
    let expected = root
        .canonicalize()
        .map_err(|e| format!("应用数据目录不可访问：{e}"))?
        .join(parent);
    if !cwd.is_dir() || cwd.parent() != Some(expected.as_path()) {
        return Err("线程工作目录不属于当前会话类型的受管目录".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::storage::Project;
    use crate::test_util::TempDirGuard;

    #[test]
    fn project_path_must_match_id_even_if_both_projects_are_registered() {
        let root = TempDirGuard::new("kernel-project-binding");
        let db = DispatcherDb::new(root.path().join("db.sqlite3")).unwrap();
        let projects = ["one", "two"].map(|id| {
            let path = root.path().join(id);
            std::fs::create_dir(&path).unwrap();
            Project {
                id: id.into(),
                name: id.into(),
                path: path.display().to_string(),
                last_opened_at: 0,
            }
        });
        db.save_projects_all(&projects).unwrap();
        let cwd = root.path().join("one").canonicalize().unwrap();
        check_project(&db, "one", &cwd).unwrap();
        assert!(check_project(&db, "two", &cwd).is_err());
        assert!(check_project(&db, "missing", &cwd).is_err());
    }

    #[test]
    fn moved_chat_keeps_original_cwd_but_cannot_use_the_app_root() {
        let root = TempDirGuard::new("kernel-chat-cwd");
        let db = DispatcherDb::new(root.path().join("db.sqlite3")).unwrap();
        let path = root.path().join("chat-workspaces/tech");
        std::fs::create_dir_all(&path).unwrap();
        let mut binding = KernelThreadBinding {
            thread_id: "t".into(),
            kind: "chat".into(),
            category_id: "moved".into(),
            cwd: path.display().to_string(),
            project_id: String::new(),
            custom_title: None,
            created_at: String::new(),
            updated_at: String::new(),
        };
        check_thread_cwd(&db, root.path(), &binding).unwrap();
        binding.cwd = root.path().display().to_string();
        assert!(check_thread_cwd(&db, root.path(), &binding).is_err());
    }
}
