//! 文件树、只读预览与小文本编辑。路径解析和整个文件操作都在阻塞线程完成。

use std::fs;
use std::io::{ErrorKind, Read};
use std::path::Path;

use anyhow::{ensure, Context, Result};
use base64::Engine;
use tauri::State;
use tokio::sync::Semaphore;

use super::{in_workspace, Workspace};
use crate::agent::DispatcherState;
use crate::shared::error::CommandResult;

#[derive(Debug, serde::Serialize)]
pub(crate) struct FsEntry {
    name: String,
    path: String,
    is_dir: bool,
    extension: Option<String>,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ImagePreviewData {
    data_url: String,
    mime_type: String,
    byte_length: u64,
}

pub(crate) const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    ".next",
    ".nuxt",
    "dist",
    "build",
    "target",
    "__pycache__",
    ".cache",
    "coverage",
    ".turbo",
    ".expo",
    "out",
    ".output",
    ".venv",
    "venv",
    ".tox",
];

const IGNORED_FILES: &[&str] = &[".DS_Store"];

const MAX_IMAGE_PREVIEW_BYTES: u64 = 10 * 1024 * 1024;

fn previewable_image_mime_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

const TEXT_LIMIT: usize = 2 * 1024 * 1024;
static DIRECTORY_READS: Semaphore = Semaphore::const_new(8);

#[tauri::command]
pub async fn read_dir_entries(
    state: State<'_, DispatcherState>,
    path: String,
    project_path: String,
) -> CommandResult<Vec<FsEntry>> {
    // 展开多个目录后刷新时限制并发，不占满宿主的阻塞线程池。
    let permit = DIRECTORY_READS.acquire().await.map_err(|e| e.to_string())?;
    in_workspace(&state, project_path, move |root| {
        let _permit = permit;
        list_directory(&root, &path).with_context(|| format!("读取目录失败（{path}）"))
    })
    .await
}

fn list_directory(root: &Workspace, path: &str) -> Result<Vec<FsEntry>> {
    let dir = root.resolve(path)?;
    let mut result = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| anyhow::anyhow!("目录中有非 UTF-8 文件名"))?;
        let kind = entry.file_type()?;
        let is_dir = kind.is_dir() || kind.is_symlink() && entry.path().is_dir();
        let ignored = if is_dir { IGNORED_DIRS } else { IGNORED_FILES };
        if ignored.contains(&name.as_str()) {
            continue;
        }
        let child = Path::new(path).join(&name);
        let extension = child
            .extension()
            .and_then(|ext| ext.to_str())
            .map(str::to_lowercase);
        result.push(FsEntry {
            name,
            path: child.to_string_lossy().into_owned(),
            is_dir,
            extension,
        });
    }
    result.sort_by_cached_key(|entry| (!entry.is_dir, entry.name.to_lowercase()));
    Ok(result)
}

/// 空文本返回空字符串。超过编辑上限时返回 null，交给只读查看器读取一次。
#[tauri::command]
pub async fn read_file_content(
    state: State<'_, DispatcherState>,
    path: String,
    project_path: String,
) -> CommandResult<Option<String>> {
    in_workspace(&state, project_path, move |root| {
        read_text(&root.file(&path)?).with_context(|| format!("读取文件失败（{path}）"))
    })
    .await
}

fn read_text(path: &Path) -> Result<Option<String>> {
    let file = fs::File::open(path)?;
    let len = file.metadata()?.len();
    if len > TEXT_LIMIT as u64 {
        return Ok(None);
    }
    let mut bytes = Vec::with_capacity(len as usize);
    file.take(TEXT_LIMIT as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > TEXT_LIMIT {
        return Ok(None);
    }
    ensure!(!bytes.contains(&0), "二进制文件不能作为文本编辑");
    Ok(Some(
        String::from_utf8(bytes).context("文件不是有效的 UTF-8 文本")?,
    ))
}

#[tauri::command]
pub async fn read_image_preview(
    state: State<'_, DispatcherState>,
    path: String,
    project_path: String,
) -> CommandResult<ImagePreviewData> {
    in_workspace(&state, project_path, move |root| {
        let file = root.file(&path)?;
        let mime = previewable_image_mime_type(&file).context("不支持的图片格式")?;
        let mut bytes = Vec::new();
        fs::File::open(&file)?
            .take(MAX_IMAGE_PREVIEW_BYTES + 1)
            .read_to_end(&mut bytes)
            .with_context(|| format!("读取图片失败（{path}）"))?;
        ensure!(
            bytes.len() as u64 <= MAX_IMAGE_PREVIEW_BYTES,
            "预览图片不能超过 10 MB"
        );
        Ok(ImagePreviewData {
            byte_length: bytes.len() as u64,
            mime_type: mime.to_owned(),
            data_url: format!(
                "data:{mime};base64,{}",
                base64::engine::general_purpose::STANDARD.encode(bytes)
            ),
        })
    })
    .await
}

#[tauri::command]
pub async fn write_file_content(
    state: State<'_, DispatcherState>,
    path: String,
    content: String,
    project_path: String,
) -> CommandResult<()> {
    in_workspace(&state, project_path, move |root| {
        ensure!(content.len() <= TEXT_LIMIT, "编辑内容不能超过 2 MiB");
        crate::shared::atomic_write(&root.file(&path)?, content)
            .map_err(anyhow::Error::msg)
            .with_context(|| format!("写入文件失败（{path}）"))
    })
    .await
}

#[tauri::command]
pub async fn move_fs_entry(
    state: State<'_, DispatcherState>,
    source_path: String,
    destination_path: String,
    project_path: String,
) -> CommandResult<()> {
    in_workspace(&state, project_path, move |root| {
        move_entry(&root, &source_path, &destination_path)
    })
    .await
}

fn move_entry(root: &Workspace, from: &str, to: &str) -> Result<()> {
    let source = root.entry(from)?;
    let destination = root.entry(to)?;
    if source == destination {
        return Ok(());
    }
    match destination.symlink_metadata() {
        Ok(meta) => {
            // 在大小写不敏感的磁盘上允许只调整文件名大小写。绝不覆盖已有链接。
            ensure!(
                !meta.is_symlink()
                    && !source.symlink_metadata()?.is_symlink()
                    && source.canonicalize()? == destination.canonicalize()?,
                "目标位置已存在同名文件或目录"
            );
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(e).context("读取目标条目失败"),
    }
    fs::rename(source, destination).with_context(|| format!("移动文件失败（{from} → {to}）"))
}

#[tauri::command]
pub async fn delete_fs_entry(
    state: State<'_, DispatcherState>,
    path: String,
    project_path: String,
) -> CommandResult<()> {
    in_workspace(&state, project_path, move |root| delete_entry(&root, &path)).await
}

fn delete_entry(root: &Workspace, path: &str) -> Result<()> {
    let entry = root.entry(path)?;
    if entry.symlink_metadata()?.is_dir() {
        fs::remove_dir_all(entry)
    } else {
        fs::remove_file(entry)
    }
    .with_context(|| format!("删除文件失败（{path}）"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    #[test]
    fn text_boundary_does_not_treat_empty_or_binary_files_as_large() {
        let temp = TempDirGuard::new("file-view");
        let path = temp.path().join("note");
        fs::write(&path, "").unwrap();
        assert_eq!(read_text(&path).unwrap().as_deref(), Some(""));
        fs::write(&path, "你好").unwrap();
        assert_eq!(read_text(&path).unwrap().as_deref(), Some("你好"));
        fs::write(&path, [0, 1]).unwrap();
        assert!(read_text(&path).is_err());
        fs::write(&path, vec![b'x'; TEXT_LIMIT]).unwrap();
        assert_eq!(read_text(&path).unwrap().unwrap().len(), TEXT_LIMIT);
        fs::write(&path, vec![b'x'; TEXT_LIMIT + 1]).unwrap();
        assert!(read_text(&path).unwrap().is_none());
    }

    #[cfg(unix)]
    #[test]
    fn move_and_delete_act_on_the_link_not_its_target() {
        use std::os::unix::fs::symlink;
        let temp = TempDirGuard::new("entry-link");
        let root = Workspace(temp.path().canonicalize().unwrap());
        let file = root.0.join("original");
        fs::write(&file, "keep").unwrap();
        let link = root.0.join("link");
        let renamed = root.0.join("renamed");
        symlink(&file, &link).unwrap();
        assert!(move_entry(&root, file.to_str().unwrap(), link.to_str().unwrap()).is_err());
        move_entry(&root, link.to_str().unwrap(), renamed.to_str().unwrap()).unwrap();
        assert!(renamed.is_symlink());
        delete_entry(&root, renamed.to_str().unwrap()).unwrap();
        assert!(!renamed.is_symlink());
        assert_eq!(fs::read_to_string(file).unwrap(), "keep");
    }
}
