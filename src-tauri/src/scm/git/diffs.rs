//! IPC 和主区使用相同的差异标签类型，避免不完整的参数组合。
use super::{check_file, check_hash, Repository};
use crate::agent::DispatcherState;
use crate::shared::error::CommandResult;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum DiffTarget {
    Commit { hash: String },
    CommitFile { hash: String, file_path: String },
    File { file_path: String, staged: bool },
}

#[tauri::command]
pub async fn git_diff(
    state: tauri::State<'_, DispatcherState>,
    project_path: String,
    target: DiffTarget,
) -> CommandResult<String> {
    let repo = Repository::open(&state, &project_path).await?;
    diff(&repo, target).await
}

pub(super) async fn diff(repo: &Repository, target: DiffTarget) -> CommandResult<String> {
    let limit = if matches!(target, DiffTarget::File { .. }) {
        200 * 1024
    } else {
        500 * 1024
    };
    let data = match target {
        DiffTarget::Commit { hash } => {
            check_hash(&hash)?;
            repo.run(&["show", "--format=", "--first-parent", &hash, "--"])
                .await?
        }
        DiffTarget::CommitFile { hash, file_path } => {
            check_hash(&hash)?;
            check_file(&file_path)?;
            repo.run(&[
                "show",
                "--format=",
                "--first-parent",
                &hash,
                "--",
                &file_path,
            ])
            .await?
        }
        DiffTarget::File { file_path, staged } => {
            check_file(&file_path)?;
            if staged {
                repo.run(&["diff", "--cached", "--", &file_path]).await?
            } else {
                let raw = repo.run(&["diff", "--", &file_path]).await?;
                // 只对 Git 确认为未跟踪的文件做全文差异。已暂存或干净的文件不能误报为新增。
                if raw.is_empty()
                    && repo
                        .text(&[
                            "ls-files",
                            "--others",
                            "--exclude-standard",
                            "-z",
                            "--",
                            &file_path,
                        ])
                        .await?
                        .split_terminator('\0')
                        .any(|name| name == file_path)
                {
                    repo.run(&["diff", "--no-index", "--", "/dev/null", &file_path])
                        .await?
                } else {
                    raw
                }
            }
        }
    };
    let mut text = String::from_utf8_lossy(&data[..data.len().min(limit)]).into_owned();
    if data.len() > limit {
        text.push_str("\n…（差异内容过长，已截断）");
    }
    Ok(text)
}
