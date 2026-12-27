//! 只接受系统剪贴板中的真实文件。前端只指定工作区与粘贴落点。

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use anyhow::{bail, ensure, Context, Result};
use tauri::{AppHandle, State};

use super::{in_workspace, Workspace};
use crate::agent::DispatcherState;
use crate::platform::clipboard_files;
use crate::shared::error::CommandResult;

/// NSPasteboard 操作留在主线程，路径校验与磁盘复制均使用阻塞线程。
async fn clipboard<T: Send + 'static>(
    app: AppHandle,
    action: impl FnOnce() -> CommandResult<T> + Send + 'static,
) -> CommandResult<T> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(action());
    })
    .map_err(|e| e.to_string())?;
    receiver.await.map_err(|e| format!("剪贴板任务中断：{e}"))?
}

#[tauri::command]
pub async fn clipboard_write_files(
    app: AppHandle,
    state: State<'_, DispatcherState>,
    path: String,
    project_path: String,
) -> CommandResult<()> {
    let path = in_workspace(&state, project_path, move |root| {
        root.resolve(&path)?;
        Ok(path)
    })
    .await?;
    clipboard(app, move || clipboard_files::write_file(path)).await
}

#[tauri::command]
pub async fn copy_fs_entry(
    app: AppHandle,
    state: State<'_, DispatcherState>,
    destination_dir: String,
    project_path: String,
) -> CommandResult<Vec<String>> {
    let sources = clipboard(app, clipboard_files::read_files).await?;
    in_workspace(&state, project_path, move |root| {
        copy_entries(&root, &sources, &destination_dir)
    })
    .await
}

fn copy_entries(root: &Workspace, sources: &[String], destination: &str) -> Result<Vec<String>> {
    ensure!(!sources.is_empty(), "剪贴板里没有文件，请先复制文件或目录");
    let dir = root.resolve(destination)?;
    ensure!(dir.is_dir(), "目标不是目录：{destination}");
    sources
        .iter()
        .map(|source| {
            copy_entry(Path::new(source), &dir)
                .map(|path| path.to_string_lossy().into_owned())
                .with_context(|| format!("复制失败（{source}）"))
        })
        .collect()
}

fn copy_entry(source: &Path, dir: &Path) -> Result<PathBuf> {
    ensure!(source.is_absolute(), "源路径必须是绝对路径");
    let meta = source.metadata().context("无法读取源文件")?;
    ensure!(meta.is_file() || meta.is_dir(), "只能复制普通文件或目录");
    if meta.is_dir() {
        ensure!(
            !dir.starts_with(source.canonicalize()?),
            "不能把目录复制到它自己的子目录里"
        );
    }
    let name = source
        .file_name()
        .and_then(|s| s.to_str())
        .context("无法确定源文件名")?;
    let stem = if meta.is_dir() {
        name
    } else {
        source.file_stem().and_then(|s| s.to_str()).unwrap_or(name)
    };
    let extension = &name[stem.len()..];
    // 直接独占创建，不在 exists 检查和写入之间留下相互覆盖的窗口。
    for index in 0..=999 {
        let target = dir.join(match index {
            0 => name.to_owned(),
            1 => format!("{stem} 副本{extension}"),
            _ => format!("{stem} 副本 {index}{extension}"),
        });
        let created = if meta.is_dir() {
            create_directory(&target).map(|_| None)
        } else {
            fs::File::create_new(&target).map(Some)
        };
        let file = match created {
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            other => other?,
        };
        let result = match file {
            Some(out) => copy_file(source, out),
            None => copy_directory(source, &target),
        };
        if let Err(error) = result {
            let cleanup = if meta.is_dir() {
                fs::remove_dir_all(&target)
            } else {
                fs::remove_file(&target)
            };
            cleanup.with_context(|| {
                format!("{error:#}。清理未完成副本失败（{}）", target.display())
            })?;
            return Err(error);
        }
        return Ok(target);
    }
    bail!("同名副本过多：{name}")
}

fn copy_file(source: &Path, mut target: fs::File) -> Result<()> {
    let mut input = fs::File::open(source)?;
    target.set_permissions(input.metadata()?.permissions())?;
    std::io::copy(&mut input, &mut target)?;
    Ok(())
}

fn create_directory(path: &Path) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

fn copy_directory(source: &Path, target: &Path) -> Result<()> {
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let from = entry.path();
        let to = target.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            create_directory(&to)?;
            copy_directory(&from, &to)?;
        } else if kind.is_file() {
            copy_file(&from, fs::File::create_new(&to)?)?;
        } else if kind.is_symlink() {
            // 复制链接本身，不把它指向的外部内容复制进项目。
            #[cfg(unix)]
            std::os::unix::fs::symlink(fs::read_link(&from)?, &to)?;
            #[cfg(windows)]
            if from.is_dir() {
                std::os::windows::fs::symlink_dir(fs::read_link(&from)?, &to)?;
            } else {
                std::os::windows::fs::symlink_file(fs::read_link(&from)?, &to)?;
            }
        } else {
            bail!("无法复制特殊文件：{}", from.display());
        }
    }
    fs::set_permissions(target, source.metadata()?.permissions())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;
    use std::fs;

    fn copy_sync(sources: &[&Path], destination: &Path, workspace: &Path) -> Result<Vec<String>> {
        let root = Workspace(workspace.canonicalize()?);
        let sources = sources
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect::<Vec<_>>();
        copy_entries(&root, &sources, &destination.to_string_lossy())
    }

    fn write_file(path: &Path, content: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, content).unwrap();
    }

    #[test]
    fn copies_file_from_outside_workspace_into_destination() {
        let dir = TempDirGuard::new("aha-fs-copy-file");
        let workspace = dir.path().join("workspace");
        let outside = dir.path().join("outside");
        fs::create_dir_all(&workspace).unwrap();
        let source = outside.join("notes.txt");
        write_file(&source, "hello");

        let created = copy_sync(&[&source], &workspace, &workspace).unwrap();

        assert_eq!(created.len(), 1);
        assert_eq!(fs::read_to_string(&created[0]).unwrap(), "hello");
        assert!(Path::new(&created[0]).ends_with("notes.txt"));
    }

    #[test]
    fn suffixes_duplicate_names_instead_of_overwriting() {
        let dir = TempDirGuard::new("aha-fs-copy-dupe");
        let workspace = dir.path().join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let source = dir.path().join("report.md");
        write_file(&source, "v1");

        let first = copy_sync(&[&source], &workspace, &workspace).unwrap();
        let second = copy_sync(&[&source], &workspace, &workspace).unwrap();
        let third = copy_sync(&[&source], &workspace, &workspace).unwrap();

        assert!(first[0].ends_with("report.md"));
        assert!(second[0].ends_with("report 副本.md"), "{}", second[0]);
        assert!(third[0].ends_with("report 副本 2.md"), "{}", third[0]);
        // 原文件内容不被覆盖
        assert_eq!(fs::read_to_string(&first[0]).unwrap(), "v1");
    }

    #[test]
    fn copies_directory_recursively() {
        let dir = TempDirGuard::new("aha-fs-copy-dir");
        let workspace = dir.path().join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let source = dir.path().join("assets");
        write_file(&source.join("a.txt"), "a");
        write_file(&source.join("nested/b.txt"), "b");

        let created = copy_sync(&[&source], &workspace, &workspace).unwrap();

        let copied_root = Path::new(&created[0]);
        assert!(copied_root.is_dir());
        assert_eq!(fs::read_to_string(copied_root.join("a.txt")).unwrap(), "a");
        assert_eq!(
            fs::read_to_string(copied_root.join("nested/b.txt")).unwrap(),
            "b"
        );
    }

    #[cfg(unix)]
    #[test]
    fn preserves_nested_links_and_does_not_overwrite_dangling_names() {
        use std::os::unix::fs::symlink;
        let tmp = TempDirGuard::new("copy-links");
        let root = tmp.path();
        let source = root.join("source");
        let destination = root.join("target");
        fs::create_dir(&source).unwrap();
        fs::create_dir(&destination).unwrap();
        let missing = root.join("missing");
        symlink(&missing, source.join("link")).unwrap();
        symlink(&missing, destination.join("source")).unwrap();
        copy_sync(&[&source], &destination, root).unwrap();
        assert_eq!(fs::read_link(destination.join("source")).unwrap(), missing);
        assert_eq!(
            fs::read_link(destination.join("source 副本/link")).unwrap(),
            missing
        );
        assert!(!missing.exists());
    }

    #[test]
    fn copies_multiple_sources_in_one_call() {
        let dir = TempDirGuard::new("aha-fs-copy-multi");
        let workspace = dir.path().join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let first = dir.path().join("one.txt");
        let second = dir.path().join("two.txt");
        write_file(&first, "1");
        write_file(&second, "2");

        let created = copy_sync(&[&first, &second], &workspace, &workspace).unwrap();

        assert_eq!(created.len(), 2);
        assert!(Path::new(&created[0]).ends_with("one.txt"));
        assert!(Path::new(&created[1]).ends_with("two.txt"));
    }

    #[test]
    fn rejects_copying_directory_into_its_own_subtree() {
        let dir = TempDirGuard::new("aha-fs-copy-self");
        let workspace = dir.path().join("workspace");
        let source = workspace.join("docs");
        let inner = source.join("inner");
        write_file(&inner.join("keep.txt"), "x");

        let error = copy_sync(&[&source], &inner, &workspace).unwrap_err();

        assert!(format!("{error:#}").contains("自己的子目录"), "{error:?}");
    }

    #[test]
    fn rejects_destination_outside_workspace() {
        let dir = TempDirGuard::new("aha-fs-copy-outside");
        let workspace = dir.path().join("workspace");
        let outside = dir.path().join("outside");
        fs::create_dir_all(&workspace).unwrap();
        fs::create_dir_all(&outside).unwrap();
        let source = dir.path().join("file.txt");
        write_file(&source, "x");

        let error = copy_sync(&[&source], &outside, &workspace).unwrap_err();

        assert!(error.to_string().contains("允许目录"), "{error:?}");
    }

    #[test]
    fn rejects_missing_source() {
        let dir = TempDirGuard::new("aha-fs-copy-missing");
        let workspace = dir.path().join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let missing = dir.path().join("nope.txt");

        let error = copy_sync(&[&missing], &workspace, &workspace).unwrap_err();

        assert!(format!("{error:#}").contains("无法读取源文件"), "{error:?}");
    }
}
