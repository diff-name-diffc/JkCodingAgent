//! Git 输出使用 NUL 分隔，保留文件名中的空格、换行、引号与箭头。
use super::types::{GitBranchInfo, GitCommit, GitCommitFile, GitFileChange};
use super::{check_hash, check_ref, Repository};
use crate::agent::DispatcherState;
use crate::shared::error::CommandResult;
use tauri::State;

#[tauri::command]
pub async fn git_status(
    state: State<'_, DispatcherState>,
    project_path: String,
) -> CommandResult<Vec<GitFileChange>> {
    let repo = Repository::open(&state, &project_path).await?;
    status(&repo).await
}

pub(super) async fn status(repo: &Repository) -> CommandResult<Vec<GitFileChange>> {
    let raw = repo
        .text(&["status", "--porcelain=v1", "--untracked-files=all", "-z"])
        .await?;
    let mut fields = raw.split_terminator('\0');
    let mut changes = Vec::new();
    while let Some(entry) = fields.next() {
        let xy = entry
            .get(..2)
            .filter(|s| s.is_ascii())
            .ok_or("无效的 Git 状态列")?;
        let path = entry
            .get(3..)
            .filter(|s| !s.is_empty())
            .ok_or("Git 状态缺少文件名")?;
        let origin = if xy.contains(['R', 'C']) {
            Some(fields.next().ok_or("重命名缺少原路径")?)
        } else {
            None
        };
        for (i, code) in xy.chars().enumerate() {
            if code == ' ' || (code == '?' && i == 0) {
                continue;
            }
            changes.push(GitFileChange {
                path: path.into(),
                status: code.to_string(),
                staged: i == 0,
                origin_path: origin.map(str::to_string),
            });
        }
    }
    Ok(changes)
}

#[tauri::command]
pub async fn git_list_branches(
    state: State<'_, DispatcherState>,
    project_path: String,
) -> CommandResult<Vec<GitBranchInfo>> {
    let repo = Repository::open(&state, &project_path).await?;
    branches(&repo).await
}

pub(super) async fn branches(repo: &Repository) -> CommandResult<Vec<GitBranchInfo>> {
    // 每个本地分支都与自己的跟踪分支比较。符号引用（例如 origin/HEAD）不列为分支。
    let raw = repo
        .text(&[
            "for-each-ref",
            "--format=%(HEAD)%00%(refname)%00%(symref)%00%(upstream:track,nobracket)",
            "refs/heads",
            "refs/remotes",
        ])
        .await?;
    let mut result = Vec::new();
    for line in raw.lines() {
        let mut fields = line.split('\0');
        let current = fields.next() == Some("*");
        let reference = fields.next().ok_or("Git 缺少分支名称")?;
        if !fields.next().ok_or("Git 缺少符号引用列")?.is_empty() {
            continue;
        }
        let (name, remote) = if let Some(name) = reference.strip_prefix("refs/remotes/") {
            (
                name,
                Some(name.split_once('/').ok_or("Git 远端名称缺失")?.0.to_owned()),
            )
        } else {
            (
                reference
                    .strip_prefix("refs/heads/")
                    .ok_or("无效的 Git 分支引用")?,
                None,
            )
        };
        let mut item = GitBranchInfo {
            name: name.to_owned(),
            current,
            remote,
            ahead: 0,
            behind: 0,
        };
        for token in fields.next().ok_or("缺少 Git 跟踪状态")?.split(", ") {
            match token {
                "" | "gone" => {}
                _ if token.starts_with("ahead ") => {
                    item.ahead = token[6..].parse().map_err(|_| "无效的领先提交数")?
                }
                _ if token.starts_with("behind ") => {
                    item.behind = token[7..].parse().map_err(|_| "无效的落后提交数")?
                }
                _ => return Err(format!("无效的 Git 跟踪状态：{token}")),
            }
        }
        result.push(item);
    }
    Ok(result)
}

#[tauri::command]
pub async fn git_log(
    state: State<'_, DispatcherState>,
    project_path: String,
    limit: u32,
    search: String,
    branch: Option<String>,
    skip: u32,
) -> CommandResult<Vec<GitCommit>> {
    let repo = Repository::open(&state, &project_path).await?;
    log(&repo, limit, skip, branch.as_deref(), &search).await
}

pub(super) async fn log(
    repo: &Repository,
    limit: u32,
    skip: u32,
    branch: Option<&str>,
    search: &str,
) -> CommandResult<Vec<GitCommit>> {
    if !(1..=100).contains(&limit) {
        return Err("每页提交数量应在 1 到 100 之间".into());
    }
    let limit = limit.to_string();
    let skip = skip.to_string();
    let mut args = vec![
        "log",
        "-z",
        "--format=%H%x00%h%x00%an%x00%aI%x00%s%x00%D",
        "-n",
        &limit,
        "--skip",
        &skip,
    ];
    if !search.is_empty() {
        args.extend(["-i", "--fixed-strings", "--grep", search]);
    }
    if let Some(name) = branch {
        check_ref(name)?;
        args.push(name);
    }
    args.push("--");
    let raw = match repo.text(&args).await {
        Err(error) if branch.is_none() && error.contains("does not have any commits yet") => {
            return Ok(Vec::new())
        }
        result => result?,
    };
    let mut fields = raw.split_terminator('\0');
    let mut commits = Vec::new();
    while let Some(hash) = fields.next() {
        let mut next = || fields.next().ok_or("Git 提交记录不完整");
        commits.push(GitCommit {
            hash: hash.to_owned(),
            short_hash: next()?.into(),
            author: next()?.into(),
            date: next()?.into(),
            message: next()?.into(),
            refs: next()?
                .split(", ")
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect(),
        });
    }
    Ok(commits)
}

#[tauri::command]
pub async fn git_commit_files(
    state: State<'_, DispatcherState>,
    project_path: String,
    commit_hash: String,
) -> CommandResult<Vec<GitCommitFile>> {
    let repo = Repository::open(&state, &project_path).await?;
    files(&repo, &commit_hash).await
}

pub(super) async fn files(repo: &Repository, hash: &str) -> CommandResult<Vec<GitCommitFile>> {
    check_hash(hash)?;
    // Git 先输出 raw 状态，再按相同顺序输出 numstat，重命名包含两段路径。
    let raw = repo
        .text(&[
            "show",
            "--format=",
            "--first-parent",
            "--raw",
            "--numstat",
            "-z",
            "-M",
            hash,
            "--",
        ])
        .await?;
    let mut fields = raw.split_terminator('\0').peekable();
    let mut files = Vec::new();
    while fields.peek().is_some_and(|entry| entry.starts_with(':')) {
        let status = fields
            .next()
            .and_then(|s| s.split_whitespace().last())
            .and_then(|s| s.chars().next())
            .ok_or("Git 文件状态缺失")?;
        if matches!(status, 'R' | 'C') {
            fields.next().ok_or("Git 重命名原路径缺失")?;
        }
        let path = fields.next().ok_or("Git 文件路径缺失")?;
        files.push(GitCommitFile {
            path: path.to_owned(),
            status: status.to_string(),
            additions: 0,
            deletions: 0,
        });
    }
    for file in &mut files {
        let mut stats = fields.next().ok_or("提交缺少行数统计")?.splitn(3, '\t');
        let mut count = || match stats.next() {
            Some("-") => Ok(0), // 二进制文件没有行数。
            Some(n) => n.parse::<i32>().map_err(|_| "提交行数无效"),
            None => Err("提交缺少行数"),
        };
        file.additions = count()?;
        file.deletions = count()?;
        let path = match stats.next() {
            Some("") => fields.nth(1),
            other => other,
        };
        if path != Some(&file.path) {
            return Err("提交中的文件状态与行数统计不匹配".into());
        }
    }
    if fields.next().is_some() {
        return Err("提交包含多余的行数统计".into());
    }
    Ok(files)
}
