//! 会话图片只按索引和所属目录定位，工具与用户附图共享相同的归属检查。
use std::path::PathBuf;
use std::time::Duration;

use anyhow::{ensure, Context, Result};
use base64::Engine;
use tauri::Manager;

use crate::agent::db::DispatcherDb;
use crate::shared::error::{CommandResult, IntoCommandResult};
use crate::shared::path::canonicalize_existing_prefix;
use crate::shared::resources::acquire_directories;

mod data;
pub(crate) use data::ImageData;

pub(crate) struct StoredImage {
    pub id: String,
    pub path: PathBuf,
    pub data: ImageData,
}

pub(crate) fn is_valid_workspace_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn image_dir(db: &DispatcherDb, workspace: &str) -> Result<PathBuf> {
    ensure!(is_valid_workspace_id(workspace), "无效的会话标识");
    let dir = db.data_root()?.join("chat-images").join(workspace);
    ensure!(
        canonicalize_existing_prefix(&dir).map_err(anyhow::Error::msg)? == dir,
        "会话图片目录被重定向：{}",
        dir.display()
    );
    Ok(dir)
}

fn valid_image_id(id: &str) -> bool {
    (8..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

pub(crate) fn resolve_image(
    db: &DispatcherDb,
    workspace: Option<&str>,
    id: &str,
) -> Result<PathBuf> {
    ensure!(valid_image_id(id), "无效的图片标识");
    let (owner, path) = db.chat_image_location(id, workspace)?;
    let dir = image_dir(db, &owner)?;
    ensure!(
        path.parent() == Some(&dir)
            && path.file_stem().and_then(|s| s.to_str()) == Some(id)
            && path.is_file()
            && !path.is_symlink(),
        "图片已丢失或位置不正确：{id}"
    );
    Ok(path)
}

/// 先在阻塞线程校验数据，拿到目录租约后再校验绑定。删除完成后到达的上传不能重建目录。
pub(crate) async fn save_image(
    db: &DispatcherDb,
    workspace: &str,
    bytes: Vec<u8>,
    source: &'static str,
    prompt: Option<&str>,
) -> Result<StoredImage> {
    let db = db.clone();
    let workspace = workspace.to_owned();
    let prompt = prompt.map(str::to_owned);
    let (data, db, workspace, dir) = tokio::task::spawn_blocking(move || -> Result<_> {
        let dir = image_dir(&db, &workspace)?;
        Ok((ImageData::prepare(bytes)?, db, workspace, dir))
    })
    .await??;
    let lease = acquire_directories(vec![dir.clone()], Duration::from_secs(10))
        .await
        .map_err(anyhow::Error::msg)?;
    tokio::task::spawn_blocking(move || -> Result<_> {
        let _lease = lease;
        ensure!(
            db.get_kernel_thread_binding(&workspace)?.is_some(),
            "会话不存在或已删除"
        );
        ensure!(image_dir(&db, &workspace)? == dir, "会话图片目录已改变");
        std::fs::create_dir_all(&dir).context("创建会话图片目录失败")?;
        let id = uuid::Uuid::new_v4().to_string();
        let path = dir.join(format!("{id}.{}", data.ext));
        let image = StoredImage { id, path, data };
        std::fs::write(&image.path, &image.data.bytes).context("写入会话图片失败")?;
        if let Err(error) = db.register_chat_image(&workspace, &image, source, prompt.as_deref()) {
            std::fs::remove_file(&image.path)
                .with_context(|| format!("图片索引失败（{error:#}）且无法清理未登记文件"))?;
            return Err(error);
        }
        Ok(image)
    })
    .await?
}

#[tauri::command]
pub async fn save_chat_image(
    workspace_id: String,
    image_data_base64: String,
    state: tauri::State<'_, crate::agent::DispatcherState>,
) -> CommandResult<String> {
    let bytes = tokio::task::spawn_blocking(move || {
        base64::engine::general_purpose::STANDARD.decode(image_data_base64)
    })
    .await
    .map_err(|e| format!("图片解码任务失败：{e}"))?
    .map_err(|e| format!("无法解码图片：{e}"))?;
    save_image(state.db(), &workspace_id, bytes, "user_paste", None)
        .await
        .map(|image| image.id)
        .context("保存聊天图片失败")
        .into_command_result()
}

/// Tauri 在 macOS 使用 chat-image://localhost/{id}，也兼容直接把 id 放在 host 的形式。
pub(crate) fn handle_chat_image_scheme(
    ctx: tauri::UriSchemeContext<'_, tauri::Wry>,
    request: tauri::http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    let uri = request.uri();
    let raw = uri.path().trim_start_matches('/');
    let id = if raw.is_empty() {
        uri.host().unwrap_or_default()
    } else {
        raw
    }
    .to_owned();
    let db = ctx
        .app_handle()
        .state::<crate::agent::DispatcherState>()
        .db()
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let response = serve_image(&db, &id).unwrap_or_else(|error| {
            eprintln!("读取会话图片失败：{error:#}");
            tauri::http::Response::builder()
                .status(404)
                .body(Vec::new())
                .expect("static 404 response")
        });
        responder.respond(response);
    });
}

fn serve_image(db: &DispatcherDb, id: &str) -> Result<tauri::http::Response<Vec<u8>>> {
    let path = resolve_image(db, None, id)?;
    let mime = match path.extension().and_then(|ext| ext.to_str()) {
        Some("png") => "image/png",
        Some("jpeg" | "jpg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        _ => anyhow::bail!("不支持的图片格式"),
    };
    Ok(tauri::http::Response::builder()
        .header("Content-Type", mime)
        .header("Cache-Control", "private, max-age=31536000, immutable")
        .body(std::fs::read(path)?)?)
}

#[cfg(test)]
mod tests;
