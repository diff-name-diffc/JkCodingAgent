//! 仅对已授权项目运行 Git。所有命令共享目录校验、进程与错误处理。
pub(crate) mod commit_message;
pub(crate) mod diffs;
pub(crate) mod mutations;
pub(crate) mod queries;
mod types;

use crate::agent::DispatcherState;
use crate::shared::error::CommandResult;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

struct Repository(PathBuf);

impl Repository {
    async fn open(state: &DispatcherState, path: &str) -> CommandResult<Self> {
        state.validate_project_workspace(path).await.map(Self)
    }

    /// 参数均直接传给 Git。工作树路径按字面量处理，避免把文件名当作匹配表达式。
    async fn run(&self, args: &[&str]) -> CommandResult<Vec<u8>> {
        let action = args[0];
        let root = self.0.clone();
        let mut cmd = tokio::process::Command::new("git");
        cmd.current_dir(&root)
            .args([
                "--no-pager",
                "--literal-pathspecs",
                "-c",
                "core.quotePath=false",
                "-c",
                "color.ui=false",
            ])
            .args(args)
            .env("LC_ALL", "C")
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if let Some(parent) = root.parent() {
            cmd.env("GIT_CEILING_DIRECTORIES", parent);
        }
        let list = action == "for-each-ref";
        let child = tokio::task::spawn_blocking(move || -> std::io::Result<_> {
            // 非仓库项目也能正常使用聊天，不展示分支入口。
            if list && !root.join(".git").try_exists()? {
                return Ok(None);
            }
            cmd.spawn().map(Some)
        })
        .await
        .map_err(|e| format!("启动 Git 任务失败：{e}"))?
        .map_err(|e| format!("无法启动 git {action}：{e}"))?;
        let Some(child) = child else {
            return Ok(Vec::new());
        };
        let wait = child.wait_with_output();
        let output = match action {
            "status" | "diff" | "show" | "log" | "for-each-ref" | "ls-files" => {
                let seconds = if action == "status" { 5 } else { 10 };
                tokio::time::timeout(Duration::from_secs(seconds), wait)
                    .await
                    .map_err(|_| format!("git {action} 执行超时（{seconds} 秒）"))?
            }
            _ => wait.await,
        }
        .map_err(|e| format!("读取 git {action} 输出失败：{e}"))?;
        // --no-index 用 1 表示两个文件存在差异。
        if !output.status.success()
            && !(args.starts_with(&["diff", "--no-index"]) && output.status.code() == Some(1))
        {
            return Err(format!(
                "git {action} 失败（{}）：{}",
                output.status,
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
        Ok(output.stdout)
    }

    async fn text(&self, args: &[&str]) -> CommandResult<String> {
        String::from_utf8(self.run(args).await?)
            .map_err(|e| format!("Git 输出包含非 UTF-8 数据：{e}"))
    }
}

fn check_ref(name: &str) -> CommandResult<()> {
    if name.is_empty()
        || name.len() > 256
        || name.starts_with('-')
        || name.contains("..")
        || !name
            .chars()
            .all(|ch| ch.is_alphanumeric() || matches!(ch, '/' | '-' | '_' | '.' | '@'))
    {
        return Err(format!("无效的 Git 分支名：{name}"));
    }
    Ok(())
}

fn check_hash(hash: &str) -> CommandResult<()> {
    if !matches!(hash.len(), 40 | 64) || !hash.bytes().all(|ch| ch.is_ascii_hexdigit()) {
        return Err("Git 提交 ID 无效".into());
    }
    Ok(())
}

fn check_file(path: &str) -> CommandResult<()> {
    if path.is_empty()
        || !Path::new(path)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
    {
        return Err(format!("需要项目内的相对文件路径：{path}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests;
