//! 基于项目对话模型的 AI 提交信息生成（轻量 HTTP 客户端，零 rig 依赖）。

use std::time::Duration;

use anyhow::Context;

use super::exec::run_git;
use super::{GitError, GitResult};
use crate::agent::db::AgentContext;
use crate::agent::llm_client::{
    chat_completion, resolve_purpose_specs, ChatMessage, PurposeModelSpec,
};
use crate::agent::DispatcherState;
use crate::project::read_project_config;
use crate::shared::error::{CommandResult, IntoCommandResult};
use crate::shared::truncate_for_display;

#[tauri::command]
pub async fn generate_commit_message(
    project_path: String,
    state: tauri::State<'_, DispatcherState>,
) -> CommandResult<String> {
    let agent_config = state.agent_config();
    let settings = match state.db().get_settings_v2() {
        Ok(settings) => settings,
        Err(error) => return Err(format!("读取模型设置失败：{error:#}")),
    };
    let specs = resolve_purpose_specs(&settings, AgentContext::Project, &agent_config);
    generate_commit_message_impl(project_path.clone(), specs.chat)
        .await
        .with_context(|| format!("生成提交信息失败（{}）", project_path))
        .into_command_result()
}

async fn generate_commit_message_impl(
    project_path: String,
    mut spec: PurposeModelSpec,
) -> GitResult<String> {
    let diff_output = run_git(&project_path, &["diff", "--staged"]).await?;
    let diff = String::from_utf8_lossy(&diff_output.stdout).into_owned();
    if diff.trim().is_empty() {
        return Err(GitError::NoStagedChanges);
    }

    let diff = truncate_for_display(&diff, 50_000, "...（diff 已截断）");
    let config = read_project_config(project_path.clone()).map_err(GitError::ProjectConfig)?;
    let full_prompt = format!(
        "{}\n\n以下是 Git diff：\n```diff\n{}\n```\n\n只输出提交信息正文，不要附加解释。",
        config.git.commit_prompt, diff
    );

    if !spec.is_configured() {
        return Err(GitError::AgentFailed(
            "项目对话模型未配置 API Key".to_string(),
        ));
    }

    spec.enable_thinking = false;
    let response = tokio::time::timeout(
        Duration::from_secs(15),
        chat_completion(
            &spec,
            None,
            vec![ChatMessage::user(full_prompt)],
            spec.max_tokens,
        ),
    )
    .await
    .map_err(|_| GitError::CommitMessageTimeout)?
    .map_err(|error| GitError::AgentFailed(format!("{error:#}")))?;

    let result = response.text.trim().to_string();
    if result.is_empty() {
        return Err(GitError::EmptyAgentResult);
    }
    Ok(result)
}
