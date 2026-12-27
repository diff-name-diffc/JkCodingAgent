//! 分支、暂存、提交和远端同步。
use super::{check_file, check_ref, Repository};
use crate::agent::DispatcherState;
use crate::shared::error::CommandResult;
use tauri::State;

#[tauri::command]
pub async fn git_checkout_branch(
    state: State<'_, DispatcherState>,
    project_path: String,
    branch_name: String,
    is_remote: bool,
) -> CommandResult<()> {
    check_ref(&branch_name)?;
    let repo = Repository::open(&state, &project_path).await?;
    if is_remote {
        let (_, local) = branch_name.split_once('/').ok_or("远程分支缺少远端名称")?;
        check_ref(local)?;
        repo.run(&[
            "checkout",
            "-b",
            local,
            "--track",
            &format!("refs/remotes/{branch_name}"),
        ])
        .await?;
    } else {
        repo.run(&["checkout", &branch_name, "--"]).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn git_create_branch(
    state: State<'_, DispatcherState>,
    project_path: String,
    branch_name: String,
    from_branch: String,
) -> CommandResult<()> {
    check_ref(&branch_name)?;
    check_ref(&from_branch)?;
    Repository::open(&state, &project_path)
        .await?
        .run(&["checkout", "-b", &branch_name, &from_branch, "--"])
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn git_stage(
    state: State<'_, DispatcherState>,
    project_path: String,
    files: Vec<String>,
    unstage: bool,
) -> CommandResult<()> {
    let repo = Repository::open(&state, &project_path).await?;
    stage(&repo, &files, unstage).await
}

pub(super) async fn stage(repo: &Repository, files: &[String], unstage: bool) -> CommandResult<()> {
    if files.is_empty() {
        return Err("没有选择要操作的文件".into());
    }
    let mut args = if unstage {
        vec!["reset", "--quiet", "--"]
    } else {
        vec!["add", "--"]
    };
    for file in files {
        check_file(file)?;
        args.push(file);
    }
    repo.run(&args).await?;
    Ok(())
}

#[tauri::command]
pub async fn git_commit(
    state: State<'_, DispatcherState>,
    project_path: String,
    message: String,
) -> CommandResult<()> {
    if message.trim().is_empty() {
        return Err("请输入提交信息".into());
    }
    Repository::open(&state, &project_path)
        .await?
        .run(&["commit", "-m", &message])
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn git_push(
    state: State<'_, DispatcherState>,
    project_path: String,
    branch: Option<String>,
) -> CommandResult<()> {
    let repo = Repository::open(&state, &project_path).await?;
    if let Some(branch) = branch {
        check_ref(&branch)?;
        repo.run(&["push", "origin", &branch]).await?;
    } else {
        repo.run(&["push"]).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn git_pull(
    state: State<'_, DispatcherState>,
    project_path: String,
) -> CommandResult<()> {
    Repository::open(&state, &project_path)
        .await?
        .run(&["pull"])
        .await?;
    Ok(())
}
