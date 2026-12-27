//! 基于项目对话模型的 AI 提交信息生成（轻量 HTTP 客户端，零 rig 依赖）。

use std::time::Duration;

use anyhow::Context;

use super::Repository;
use crate::agent::db::settings::active_model;
use crate::agent::llm_client::{chat_completion, ChatMessage};
use crate::agent::DispatcherState;
use crate::project::commit_prompt;
use crate::shared::error::{CommandResult, IntoCommandResult};
use crate::shared::truncate_for_display;

#[tauri::command]
pub async fn generate_commit_message(
    project_path: String,
    state: tauri::State<'_, DispatcherState>,
) -> CommandResult<String> {
    let db = state.db().clone();
    let repo = Repository::open(&state, &project_path).await?;
    let root = repo.0.clone();
    let (spec, prompt) = tokio::task::spawn_blocking(move || {
        let settings = db.get_settings_v2()?;
        let spec = active_model(&settings.project.chat_model_configs)
            .cloned()
            .unwrap_or_default();
        Ok::<_, anyhow::Error>((spec, commit_prompt(&root)?))
    })
    .await
    .map_err(|error| format!("读取项目设置任务失败：{error}"))?
    .into_command_result()?;
    let diff = repo.run(&["diff", "--staged"]).await?;
    let diff = String::from_utf8_lossy(&diff);
    if diff.trim().is_empty() {
        return Err("没有可用于生成提交信息的已暂存变更".into());
    }

    let diff = truncate_for_display(&diff, 50_000, "...（diff 已截断）");
    let full_prompt = format!(
        "{}\n\n以下是 Git diff：\n```diff\n{}\n```\n\n只输出提交信息正文，不要附加解释。",
        prompt, diff
    );

    if spec.api_key.trim().is_empty() {
        return Err("项目对话模型未配置 API Key".into());
    }
    let response = tokio::time::timeout(
        Duration::from_secs(15),
        chat_completion(&spec, None, vec![ChatMessage::user(full_prompt)], 0.1),
    )
    .await
    .map_err(|_| "生成提交信息超时（15 秒）")?
    .context("生成提交信息失败")
    .into_command_result()?;

    let result = response.trim().to_string();
    if result.is_empty() {
        return Err("模型返回的提交信息为空".into());
    }
    Ok(result)
}
