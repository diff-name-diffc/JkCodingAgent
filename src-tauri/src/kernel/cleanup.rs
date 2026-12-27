//! 项目删除与单线程删除共用资源回收顺序。内核失败时保留本地绑定以便重试。

use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::Context;
use tokio::sync::watch;

use crate::agent::chat_workspace::ChatWorkspace;
use crate::agent::db::{projects::cleanup_project_files, DispatcherDb};
use crate::agent::DispatcherState;
use crate::browser::BrowserManager;
use crate::shared::path::canonicalize_existing_prefix;
use crate::shared::resources::{Claim, Resource, ResourceArbiter};

use super::client::format_grpc_status;
use super::proto::v1::DeleteThreadRequest;
use super::KernelManager;

pub(crate) enum Target {
    Thread(String),
    Project(String),
}

impl Target {
    fn bound_thread_ids(&self, db: &DispatcherDb) -> anyhow::Result<Vec<String>> {
        match self {
            Self::Thread(id) => Ok(db
                .get_kernel_thread_binding(id)?
                .into_iter()
                .map(|binding| binding.thread_id)
                .collect()),
            Self::Project(id) => {
                if id.is_empty() {
                    anyhow::bail!("项目 ID 不能为空");
                }
                db.find_project(id)?.context("项目不存在或已删除")?;
                db.project_session_ids(id)
            }
        }
    }
}

/// 只清理应用管理的会话目录，永不删除线程 cwd 或分类共享目录。
fn owned_dirs(root: &Path, id: &str) -> Result<[PathBuf; 2], String> {
    if !crate::chat_images::is_valid_workspace_id(id) {
        return Err(format!("非法的会话 ID：{id}"));
    }
    let root = root
        .canonicalize()
        .map_err(|e| format!("解析应用目录失败：{e}"))?;
    let dirs = [
        ChatWorkspace::session_directory(&root, id),
        root.join("chat-images").join(id),
    ];
    for dir in &dirs {
        if canonicalize_existing_prefix(dir)? != *dir {
            return Err(format!("会话目录被重定向，拒绝清理：{}", dir.display()));
        }
    }
    Ok(dirs)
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
        let ids = target
            .bound_thread_ids(&db)
            .map_err(|e| format!("查询待删除会话失败：{e:#}"))?;
        let mut dirs = Vec::new();
        for id in &ids {
            let [session, images] = owned_dirs(&root, id)?;
            dirs.push(session);
            // 项目删除计划已包含全部会话图片目录。
            if matches!(target, Target::Thread(_)) {
                dirs.push(images);
            }
        }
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
    let claims = dirs
        .iter()
        .map(|path| Claim {
            resource: Resource::LocalFilesystem(path.clone()),
            write: true,
        })
        .collect();
    let (_cancel, rx) = watch::channel(false);
    let lease = ResourceArbiter::shared()
        .acquire(
            claims,
            rx,
            tokio::time::Instant::now() + Duration::from_secs(3),
        )
        .await
        .map_err(|e| e.timeout_message())?;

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
        let deleted = match target {
            Target::Thread(id) => {
                db.delete_kernel_thread_binding(&id)?;
                vec![id]
            }
            Target::Project(id) => {
                let plan = db.delete_project(&id, &ids)?;
                cleanup_project_files(&plan);
                plan.deleted_session_ids
            }
        };
        for block in log_blocks {
            block.finish(true);
        }
        for dir in dirs {
            match std::fs::remove_dir_all(&dir) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    return Err(e).with_context(|| format!("移除会话目录失败：{}", dir.display()))
                }
            }
        }
        Ok(deleted)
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
        assert!(target.bound_thread_ids(&db).unwrap().is_empty());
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

    #[cfg(unix)]
    #[test]
    fn cleanup_rejects_redirected_parent_directory() {
        let root = TempDirGuard::new("kernel-cleanup-symlink");
        let shared = root.path().join("chat-workspaces");
        std::fs::create_dir(&shared).unwrap();
        std::os::unix::fs::symlink(&shared, root.path().join("plain-chat-browser")).unwrap();
        assert!(owned_dirs(root.path(), "session-1").is_err());
    }
}
