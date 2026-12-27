use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;

use tokio::sync::watch;

use super::{blocking, UpdateContext, UpdateFailure};
use crate::agent::log_snapshot::model::{FileFingerprint, LogSource};
use crate::shared::path::resolve_path;

pub(super) async fn resolve_local_sources(
    context: &UpdateContext,
    sources: Vec<LogSource>,
) -> Result<Vec<LogSource>, UpdateFailure> {
    let root = context.session_root.clone();
    let extra = context.extra_allowed_dirs.clone();
    blocking(move || {
        sources
            .into_iter()
            .map(|source| match source {
                LogSource::LocalFile { path } => {
                    let (file, _) = resolve_log_file(&root, &extra, &path)?;
                    Ok(LogSource::LocalFile {
                        path: file.to_string_lossy().into_owned(),
                    })
                }
                other => Ok(other),
            })
            .collect::<Result<_, String>>()
    })
    .await?
    .map_err(Into::into)
}

pub(crate) fn resolve_log_file(
    root: &Path,
    extra: &[PathBuf],
    raw: &str,
) -> Result<(PathBuf, u64), String> {
    // resolve_path 也支持尚未创建的目标。只读日志必须已存在，重新核对最终路径。
    let path = resolve_path(root, extra, raw)?
        .canonicalize()
        .map_err(|e| format!("解析本地日志路径失败：{e}"))?;
    let path = resolve_path(root, extra, path.to_str().ok_or("日志路径不是 UTF-8")?)?;
    let metadata = path
        .metadata()
        .map_err(|e| format!("读取本地日志信息失败：{e}"))?;
    if !metadata.is_file() {
        return Err(format!("本地日志不是普通文件：{}", path.display()));
    }
    Ok((path, metadata.len()))
}

pub(super) struct LocalCopyOutcome {
    pub bytes: u64,
    pub before: FileFingerprint,
    pub after: FileFingerprint,
}

pub(super) fn copy_local_file(
    source: &Path,
    destination: &Path,
    max_bytes: u64,
    cancel: watch::Receiver<bool>,
    deadline: Instant,
    counter: Arc<AtomicU64>,
) -> Result<LocalCopyOutcome, UpdateFailure> {
    use std::io::{Read, Write};

    let before = local_fingerprint(source)?;
    validate_text_file(source)?;
    let mut input = std::fs::File::open(source)
        .map_err(|error| UpdateFailure::failed(format!("打开本地日志失败：{error}")))?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut output = options
        .open(destination)
        .map_err(|error| UpdateFailure::failed(format!("创建本地日志暂存文件失败：{error}")))?;
    let mut buffer = vec![0u8; 1024 * 1024];
    let mut total = 0u64;
    loop {
        if *cancel.borrow() {
            return Err(UpdateFailure::cancelled("本地日志同步已取消"));
        }
        if Instant::now() >= deadline {
            return Err(UpdateFailure::failed("本地日志同步超过更新时间预算"));
        }
        let read = input
            .read(&mut buffer)
            .map_err(|error| UpdateFailure::failed(format!("读取本地日志失败：{error}")))?;
        if read == 0 {
            break;
        }
        total += read as u64;
        if total > max_bytes {
            return Err(UpdateFailure::failed(format!(
                "本地日志超过剩余同步预算 {max_bytes}"
            )));
        }
        output
            .write_all(&buffer[..read])
            .map_err(|error| UpdateFailure::failed(format!("写入本地日志暂存文件失败：{error}")))?;
        counter.fetch_add(read as u64, Ordering::Relaxed);
    }
    output
        .flush()
        .map_err(|error| UpdateFailure::failed(format!("刷新本地日志暂存文件失败：{error}")))?;
    let after = local_fingerprint(source)?;
    Ok(LocalCopyOutcome {
        bytes: total,
        before,
        after,
    })
}

fn local_fingerprint(path: &Path) -> Result<FileFingerprint, UpdateFailure> {
    let metadata = std::fs::metadata(path)
        .map_err(|error| UpdateFailure::failed(format!("读取源文件指纹失败：{error}")))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(FileFingerprint {
            device: Some(metadata.dev()),
            inode: Some(metadata.ino()),
            size_bytes: metadata.len(),
            mtime_secs: Some(metadata.mtime()),
        })
    }
    #[cfg(not(unix))]
    {
        let mtime_secs = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs() as i64);
        Ok(FileFingerprint {
            device: None,
            inode: None,
            size_bytes: metadata.len(),
            mtime_secs,
        })
    }
}

pub(crate) fn validate_text_file(path: &Path) -> Result<(), UpdateFailure> {
    use std::io::Read;

    let lower = path.to_string_lossy().to_ascii_lowercase();
    if [".gz", ".zip", ".xz", ".bz2", ".zst"]
        .iter()
        .any(|extension| lower.ends_with(extension))
    {
        return Err(UpdateFailure::failed(format!(
            "暂不支持压缩日志，请先选择未压缩的当前日志：{}",
            path.display()
        )));
    }
    let file = std::fs::File::open(path)
        .map_err(|error| UpdateFailure::failed(format!("打开日志文件失败：{error}")))?;
    let mut buffer = [0u8; 8192];
    let read = file
        .take(buffer.len() as u64)
        .read(&mut buffer)
        .map_err(|error| UpdateFailure::failed(format!("读取日志文件头失败：{error}")))?;
    let bytes = &buffer[..read];
    let compressed = bytes.starts_with(&[0x1f, 0x8b])
        || bytes.starts_with(b"PK\x03\x04")
        || bytes.starts_with(&[0xfd, b'7', b'z', b'X', b'Z', 0x00])
        || bytes.starts_with(&[0x28, 0xb5, 0x2f, 0xfd])
        || bytes.starts_with(b"BZh");
    if compressed {
        return Err(UpdateFailure::failed("暂不支持压缩日志内容"));
    }
    if bytes.contains(&0) {
        return Err(UpdateFailure::failed(
            "检测到 NUL 字节，按二进制文件拒绝索引；请选择文本日志",
        ));
    }
    Ok(())
}
