//! 项目删除与单线程删除共用资源回收顺序。内核失败时保留本地绑定以便重试。

use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::Context;

use crate::agent::chat_workspace::ChatWorkspace;
use crate::agent::db::DispatcherDb;
use crate::agent::DispatcherState;
use crate::browser::BrowserManager;
use crate::shared::path::canonicalize_existing_prefix;
use crate::shared::resources::acquire_directories;

use super::client::format_grpc_status;
use super::proto::v1::DeleteThreadRequest;
use super::KernelManager;

pub(crate) enum Target {
    Thread(String),
    Project(String),
}

impl Target {
    fn plan(&self, db: &DispatcherDb, root: &Path) -> anyhow::Result<(Vec<String>, Vec<PathBuf>)> {
        let mut dirs = Vec::new();
        let ids = match self {
            Self::Thread(id) => match db.get_kernel_thread_binding(id)? {
                Some(binding) => {
                    if binding.kind == "architecture" && !binding.cwd.is_empty() {
                        let arch_root = root
                            .canonicalize()
                            .context("解析应用目录失败")?
                            .join("architecture-workspaces");
                        let cwd = PathBuf::from(&binding.cwd);
                        if cwd.parent() == Some(arch_root.as_path()) {
                            dirs.push(cwd);
                        }
                    }
                    vec![binding.thread_id]
                }
                None => Vec::new(),
            },
            Self::Project(id) => {
                let project = db.find_project(id)?.context("项目不存在或已删除")?;
                // 只删除宿主管理的运行目录。配置文件和项目源码原地保留。
                let base = Path::new(&project.path).join(".jkcodingagent");
                if !base.is_absolute() {
                    anyhow::bail!("无效的项目路径：{}", project.path);
                }
                dirs.extend([base.join("browser-profile"), base.join("local_env")]);
                db.project_session_ids(id)?
            }
        };
        for id in &ids {
            dirs.extend(owned_dirs(root, id).map_err(anyhow::Error::msg)?);
        }
        for dir in &dirs {
            ensure_owned(dir)?;
        }
        Ok((ids, dirs))
    }
}

fn ensure_owned(dir: &Path) -> anyhow::Result<()> {
    if canonicalize_existing_prefix(dir).map_err(anyhow::Error::msg)? != dir {
        anyhow::bail!("目录被重定向，拒绝清理：{}", dir.display());
    }
    Ok(())
}

/// 只清理应用管理的会话目录，永不删除线程 cwd 或分类共享目录。
fn owned_dirs(root: &Path, id: &str) -> Result<[PathBuf; 2], String> {
    if !crate::chat_images::is_valid_workspace_id(id) {
        return Err(format!("非法的会话 ID：{id}"));
    }
    let root = root
        .canonicalize()
        .map_err(|e| format!("解析应用目录失败：{e}"))?;
    Ok([
        ChatWorkspace::session_directory(&root, id),
        root.join("chat-images").join(id),
    ])
}

pub(crate) async fn delete(
    state: &DispatcherState,
    kernel: &KernelManager,
    browser_manager: &BrowserManager,
    target: Target,
) -> Result<Vec<String>, String> {
    let db = state.db().clone();
    let root = state.agent_config().root_dir;
    let (target, ids, dirs) = tokio::task::spawn_blocking(move || {
        let (ids, dirs) = target
            .plan(&db, &root)
            .map_err(|e| format!("准备删除失败：{e:#}"))?;
        Ok::<_, String>((target, ids, dirs))
    })
    .await
    .map_err(|e| format!("准备清理会话任务失败：{e}"))??;

    // 旧版创建中断可能留下仅在内核列表可见的线程。允许内核按实例身份确认删除，
    // 但没有本地绑定时绝不据此前端 ID 推导并删除磁盘目录。
    if let Target::Thread(id) = &target {
        if ids.is_empty() {
            let (mut client, _) = kernel.ensure_client().await?;
            let req = kernel.grpc().identity_request(
                DeleteThreadRequest {
                    thread_id: id.clone(),
                },
                None,
            )?;
            client
                .delete_thread(req)
                .await
                .map_err(|s| format_grpc_status(&s))?;
            return Ok(vec![id.clone()]);
        }
    }

    // 先锁定整批会话；任一日志更新、上传或 Python 运行占用时都不删除内核线程。
    let log_blocks = ids
        .iter()
        .map(|id| state.log_snapshots().block_workspace(id))
        .collect::<Result<Vec<_>, _>>()?;
    let lease = acquire_directories(dirs.clone(), Duration::from_secs(3)).await?;

    let mut browser_guards = Vec::with_capacity(ids.len());
    if !ids.is_empty() {
        let (mut client, _) = kernel.ensure_client().await?;
        for id in &ids {
            let req = kernel.grpc().identity_request(
                DeleteThreadRequest {
                    thread_id: id.clone(),
                },
                None,
            )?;
            if let Err(status) = client.delete_thread(req).await {
                // 前一次批量删除可能已成功删除部分线程，允许继续完成本地清理。
                if status.code() != tonic::Code::NotFound {
                    return Err(format!(
                        "删除内核线程 {id} 失败：{}",
                        format_grpc_status(&status)
                    ));
                }
            }
            browser_guards.push(browser_manager.remove_session(state.db(), id).await?);
            state
                .term_registry()
                .close_session_terms(&state.ssh_manager(), id)
                .await;
        }
    }
    let db = state.db().clone();
    tokio::task::spawn_blocking(move || -> anyhow::Result<_> {
        // 即使调用方中途退出，清理任务仍持有全部租约直至事务完成。
        let _guards = (lease, browser_guards);
        match target {
            Target::Thread(id) => db.delete_kernel_thread_binding(&id)?,
            Target::Project(id) => db.delete_project(&id, &ids)?,
        }
        for block in log_blocks {
            block.finish(true);
        }
        for dir in dirs {
            ensure_owned(&dir)?;
            match std::fs::remove_dir_all(&dir) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    return Err(e).with_context(|| format!("移除会话目录失败：{}", dir.display()))
                }
            }
        }
        Ok(ids)
    })
    .await
    .map_err(|e| format!("清理本地会话任务失败：{e}"))?
    .map_err(|e| format!("清理本地会话失败：{e:#}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    #[test]
    fn absent_binding_never_selects_local_files_for_cleanup() {
        let root = TempDirGuard::new("kernel-cleanup-unbound");
        let db = DispatcherDb::new(root.path().join("db.sqlite3")).unwrap();
        let target = Target::Thread("unbound".into());
        assert_eq!(
            target.plan(&db, root.path()).unwrap(),
            (Vec::new(), Vec::new())
        );
    }

    #[test]
    fn cleanup_uses_only_owned_session_and_image_directories() {
        let root = TempDirGuard::new("kernel-cleanup");
        let app = root.path().canonicalize().unwrap();
        assert_eq!(
            owned_dirs(&app, "session-1").unwrap(),
            [
                app.join("plain-chat-browser/session-1"),
                app.join("chat-images/session-1"),
            ]
        );
        assert!(owned_dirs(&app, "../chat-workspaces").is_err());
        assert!(owned_dirs(&app, "").is_err());
    }

    #[test]
    fn project_plan_reserves_only_runtime_directories() {
        let dir = TempDirGuard::new("cleanup-project");
        let root = dir.path().canonicalize().unwrap();
        let db = DispatcherDb::new(root.join("db.sqlite3")).unwrap();
        let repo = root.join("project");
        std::fs::create_dir(&repo).unwrap();
        let project = crate::project::storage::Project {
            id: "p".into(),
            name: "test".into(),
            path: repo.to_string_lossy().into_owned(),
            last_opened_at: 0,
        };
        db.register_project(&project).unwrap();
        let target = Target::Project(project.id);
        let (_, dirs) = target.plan(&db, &root).unwrap();
        assert_eq!(
            dirs,
            [
                repo.join(".jkcodingagent/browser-profile"),
                repo.join(".jkcodingagent/local_env")
            ]
        );
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&root, repo.join(".jkcodingagent")).unwrap();
            assert!(target.plan(&db, &root).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn cleanup_rejects_redirected_parent_directory() {
        let root = TempDirGuard::new("kernel-cleanup-symlink");
        let shared = root.path().join("chat-workspaces");
        std::fs::create_dir(&shared).unwrap();
        std::os::unix::fs::symlink(&shared, root.path().join("plain-chat-browser")).unwrap();
        let [dir, _] = owned_dirs(root.path(), "session-1").unwrap();
        assert!(ensure_owned(&dir).is_err());
    }
}
