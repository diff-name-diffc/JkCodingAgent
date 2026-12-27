use super::{normalize_browser_url, BrowserManager, BrowserProfileImportResult, BrowserStatus};
use serde::Deserialize;
use serde_json::json;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub async fn browser_start(
    app: AppHandle,
    manager: tauri::State<'_, BrowserManager>,
    session_id: String,
) -> Result<BrowserStatus, String> {
    manager.start(app, session_id).await
}

#[tauri::command]
pub async fn browser_import_chrome_profile(
    app: AppHandle,
    manager: tauri::State<'_, BrowserManager>,
    session_id: String,
) -> Result<Option<BrowserProfileImportResult>, String> {
    // 目录授权来自宿主原生选择器，渲染进程只提交当前会话。
    let picker = app.clone();
    let selected = tokio::task::spawn_blocking(move || {
        let mut dialog = picker
            .dialog()
            .file()
            .set_title("选择 Chrome 个人资料目录（Default 或 Profile 1）");
        if let Some(root) = super::profile::chrome_user_data_roots()
            .into_iter()
            .find(|p| p.is_dir())
        {
            dialog = dialog.set_directory(root);
        }
        dialog
            .blocking_pick_folder()
            .map(|item| {
                item.into_path()
                    .map_err(|e| format!("无效的 Chrome 目录：{e}"))
            })
            .transpose()
    })
    .await
    .map_err(|e| format!("选择 Chrome 目录失败：{e}"))??;
    let Some(path) = selected else {
        return Ok(None);
    };
    manager
        .import_profile(app, session_id, path)
        .await
        .map(Some)
}

#[tauri::command]
pub async fn browser_stop(
    manager: tauri::State<'_, BrowserManager>,
    session_id: String,
) -> Result<(), String> {
    manager.stop(&session_id).await
}

#[tauri::command]
pub async fn browser_preview_set(
    manager: tauri::State<'_, BrowserManager>,
    session_id: String,
    observer_id: String,
    visible: bool,
) -> Result<(), String> {
    manager.preview_set(&session_id, observer_id, visible).await
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum BrowserAction {
    Navigate { url: String },
    Back,
    Reload,
    Click { x: f64, y: f64 },
}

/// 手动控制与业务工具都由会话绑定决定工作区，界面不能覆盖工作区路径。
#[tauri::command]
pub async fn browser_action(
    app: AppHandle,
    manager: tauri::State<'_, BrowserManager>,
    session_id: String,
    action: BrowserAction,
) -> Result<BrowserStatus, String> {
    let (method, params) = match action {
        BrowserAction::Navigate { url } => (
            "open_url",
            json!({"url":normalize_browser_url(url)?,"timeout":30_000}),
        ),
        BrowserAction::Back => ("back", json!({"timeout":30_000})),
        BrowserAction::Reload => ("reload", json!({"timeout":30_000})),
        BrowserAction::Click { x, y } => ("click", json!({"x":x,"y":y,"timeout":30_000})),
    };
    manager
        .command(app, session_id.clone(), method, params)
        .await?;
    Ok(manager.status(&session_id).await)
}

#[tauri::command]
pub async fn browser_get_status(
    manager: tauri::State<'_, BrowserManager>,
    session_id: String,
) -> Result<BrowserStatus, String> {
    Ok(manager.status(&session_id).await)
}
