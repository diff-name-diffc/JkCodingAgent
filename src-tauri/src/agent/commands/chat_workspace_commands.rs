//! 普通聊天「分类文件」面板的目录总览：仅暴露当前会话临时目录的真实路径。
//! 已取消分类多工程目录绑定，前端据此把会话临时目录作为授权根复用项目页的
//! 文件命令完成浏览与编辑，本模块不提供任何读写命令。

use super::*;
use crate::agent::chat_workspace::ChatWorkspace;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatWorkspaceProjectDir {
    /// 设置中心写入的原始路径串。
    pub raw: String,
    /// 校验通过后的 canonical 绝对路径；失效为 None。
    pub canonical: Option<String>,
    /// 失效原因（canonical 为 None 时非空）。
    pub error: Option<String>,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatWorkspaceOverview {
    /// 会话临时目录（存在时为 canonical；目录可能尚未创建，保留构造路径）。
    pub session_dir: Option<String>,
    pub session_dir_exists: bool,
    pub project_dirs: Vec<ChatWorkspaceProjectDir>,
}

/// 分类文件面板总览：会话临时目录仅在 session_id 属实且为普通聊天会话时返回
/// （与 chat_upload_file 同口径 fail-closed，防项目会话 id 探测路径）；
/// 已取消多工程目录支持，`project_dirs` 恒为空列表。
#[tauri::command]
pub async fn chat_workspace_overview(
    state: tauri::State<'_, DispatcherState>,
    category_id: String,
    session_id: Option<String>,
) -> Result<ChatWorkspaceOverview, String> {
    let db = state.db().clone();
    let app_root = state.agent_config().root_dir;
    chat_workspace_overview_impl(db, app_root, category_id, session_id).await
}

async fn chat_workspace_overview_impl(
    db: DispatcherDb,
    app_root: PathBuf,
    _category_id: String,
    session_id: Option<String>,
) -> Result<ChatWorkspaceOverview, String> {
    // 配置读取（rusqlite）与路径校验（canonicalize）都是同步阻塞，统一走阻塞线程。
    tokio::task::spawn_blocking(move || {
        let session_dir = match session_id {
            Some(id) => {
                let binding = db
                    .get_kernel_thread_binding(&id)
                    .map_err(|error| format_anyhow_error(&error))?
                    .ok_or_else(|| "会话不存在或已删除".to_string())?;
                if binding.kind != "chat" {
                    return Err("仅普通聊天会话拥有会话临时目录".to_string());
                }
                let dir = ChatWorkspace::session_directory(&app_root, &id);
                // 存在时回 canonical（与 chat_upload_file 返回口径一致）；
                // 尚未创建保留构造路径，由前端显示「未创建」空态。
                Some(
                    dir.canonicalize()
                        .unwrap_or(dir)
                        .to_string_lossy()
                        .into_owned(),
                )
            }
            None => None,
        };
        let session_dir_exists = session_dir
            .as_deref()
            .map(|dir| Path::new(dir).is_dir())
            .unwrap_or(false);
        Ok(ChatWorkspaceOverview {
            session_dir,
            session_dir_exists,
            project_dirs: Vec::new(),
        })
    })
    .await
    .map_err(|error| format!("读取聊天工作区目录失败：{error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    #[tokio::test]
    async fn overview_returns_only_session_dir() {
        let guard = TempDirGuard::new("chat-workspace-overview");
        let app_root = guard.path().join("app");
        let db = DispatcherDb::new(guard.path().join("test.sqlite3")).unwrap();

        db.upsert_kernel_thread_binding(&crate::agent::db::KernelThreadBinding {
            thread_id: "chat-ws-1".to_string(),
            kind: "chat".to_string(),
            category_id: "tech".to_string(),
            project_id: String::new(),
            custom_title: None,
            cwd: String::new(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        })
        .unwrap();
        let session_id = "chat-ws-1".to_string();
        let overview = chat_workspace_overview_impl(
            db.clone(),
            app_root.clone(),
            "tech".to_string(),
            Some(session_id.clone()),
        )
        .await
        .unwrap();

        // 尚未创建临时目录：路径确定性可得，且不再返回多工程目录。
        assert!(!overview.session_dir_exists);
        let expected = ChatWorkspace::session_directory(&app_root, &session_id);
        assert_eq!(
            overview.session_dir.as_deref(),
            Some(expected.to_str().unwrap())
        );
        assert!(overview.project_dirs.is_empty());

        std::fs::create_dir_all(&expected).unwrap();
        let overview = chat_workspace_overview_impl(
            db.clone(),
            app_root.clone(),
            "tech".to_string(),
            Some(session_id.clone()),
        )
        .await
        .unwrap();
        assert!(overview.session_dir_exists);
        assert_eq!(
            overview.session_dir.as_deref(),
            Some(expected.canonicalize().unwrap().to_str().unwrap())
        );
        assert!(overview.project_dirs.is_empty());

        // 非普通聊天会话 fail-closed；无 session_id → 无会话目录且无工程目录。
        db.upsert_kernel_thread_binding(&crate::agent::db::KernelThreadBinding {
            thread_id: "proj-ws-1".to_string(),
            kind: "project".to_string(),
            category_id: String::new(),
            project_id: "proj-1".to_string(),
            custom_title: None,
            cwd: String::new(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            updated_at: "2026-01-01T00:00:00Z".to_string(),
        })
        .unwrap();
        let error = chat_workspace_overview_impl(
            db.clone(),
            app_root.clone(),
            "tech".to_string(),
            Some("proj-ws-1".to_string()),
        )
        .await
        .unwrap_err();
        assert!(error.contains("仅普通聊天"), "{error}");
        let unknown =
            chat_workspace_overview_impl(db, app_root, "no-such-category".to_string(), None)
                .await
                .unwrap();
        assert!(unknown.project_dirs.is_empty());
        assert!(unknown.session_dir.is_none());
    }
}
