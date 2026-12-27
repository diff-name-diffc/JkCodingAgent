use anyhow::Context;
use serde::Serialize;
use tauri_plugin_dialog::DialogExt;

use crate::agent::DispatcherState;
use crate::shared::error::{CommandResult, IntoCommandResult};

#[derive(Serialize, Clone, Debug)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub path: String,
    #[serde(rename = "lastOpenedAt")]
    pub last_opened_at: i64,
}

#[tauri::command]
pub async fn load_projects(
    state: tauri::State<'_, DispatcherState>,
) -> CommandResult<Vec<Project>> {
    let db = state.db().clone();
    tokio::task::spawn_blocking(move || {
        db.list_projects()
            .context("加载项目列表失败")
            .into_command_result()
    })
    .await
    .map_err(|error| format!("加载项目列表任务失败：{error}"))?
}

/// 已登记项目只接收 id。新增项目的路径必须来自用户在系统文件夹选择器中的选择。
#[tauri::command]
pub async fn open_project(
    app: tauri::AppHandle,
    state: tauri::State<'_, DispatcherState>,
    project_id: Option<String>,
) -> CommandResult<Option<Project>> {
    let db = state.db().clone();
    if let Some(id) = project_id {
        return tokio::task::spawn_blocking(move || {
            db.touch_project(&id, chrono::Utc::now().timestamp_millis())
                .map(Some)
                .into_command_result()
        })
        .await
        .map_err(|error| format!("打开项目任务失败：{error}"))?;
    }
    tokio::task::spawn_blocking(move || {
        let Some(folder) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        let selected = folder
            .into_path()
            .map_err(|error| format!("选择的目录路径无效：{error}"))?;
        let path = selected
            .canonicalize()
            .map_err(|error| format!("读取项目目录失败：{error}"))?;
        if !path.is_dir() {
            return Err("项目路径不是目录".to_string());
        }
        let raw = path.to_str().ok_or("项目路径包含非 UTF-8 字符")?;
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or(raw);
        db.register_project(&Project {
            id: uuid::Uuid::new_v4().to_string(),
            name: name.to_owned(),
            path: raw.to_owned(),
            last_opened_at: chrono::Utc::now().timestamp_millis(),
        })
        .map(Some)
        .into_command_result()
    })
    .await
    .map_err(|error| format!("选择项目任务失败：{error}"))?
}

/// `project_delete` 的返回值：随删除结果带出被级联删除的会话 id，
/// 供前端清理模块级内存 store 中这些会话的残留状态。
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDeleteResult {
    pub deleted_session_ids: Vec<String>,
}

/// 删除项目：级联清理该项目全部会话（DB 记录 + 聊天图片文件 + 工具产物）
/// 与项目仓库内应用自有的运行期数据目录（browser-profile / local_env）。
/// config.toml / mcp.json 可能随仓库共享，保留不删。
#[tauri::command]
pub async fn project_delete(
    state: tauri::State<'_, DispatcherState>,
    kernel: tauri::State<'_, crate::kernel::KernelManager>,
    browser_manager: tauri::State<'_, crate::browser::BrowserManager>,
    project_id: String,
) -> CommandResult<ProjectDeleteResult> {
    let deleted_session_ids = crate::kernel::cleanup::delete(
        &state,
        &kernel,
        &browser_manager,
        crate::kernel::cleanup::Target::Project(project_id),
    )
    .await?;
    Ok(ProjectDeleteResult {
        deleted_session_ids,
    })
}
