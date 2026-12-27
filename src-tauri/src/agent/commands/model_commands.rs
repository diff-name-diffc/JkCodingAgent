use super::*;
use crate::agent::llm_client::{chat_completion, fetch_models, ChatMessage};
use crate::agent::tool_policy::IMAGE_TIMEOUT;
use crate::agent::tools_core::image_api;
use anyhow::{anyhow, Context};

#[tauri::command]
pub async fn dispatcher_fetch_models(
    api_base: String,
    api_key: String,
) -> Result<Vec<String>, String> {
    fetch_models(&api_base, &api_key)
        .await
        .map_err(|error| format_anyhow_error(&error))
}

#[tauri::command]
pub async fn dispatcher_test_model(
    state: tauri::State<'_, DispatcherState>,
    kind: String,
    config: DispatcherModelConfig,
) -> Result<String, String> {
    let result = match kind.as_str() {
        "chat" => test_chat_compatible_model("对话模型", config, false).await,
        "vision" => test_chat_compatible_model("视觉模型", config, true).await,
        "image" | "imageEdit" => {
            let db = state.db().clone();
            let timeouts = run_dispatcher_db("读取图片超时", move || {
                Ok(db.get_settings_v2()?.tool_timeouts)
            })
            .await?;
            let edit = kind == "imageEdit";
            let configured = if edit {
                timeouts.edit_image_secs
            } else {
                timeouts.generate_image_secs
            };
            test_image_model(config, edit, IMAGE_TIMEOUT.resolve(None, configured)).await
        }
        other => Err(anyhow!("未知模型类型：{other}")),
    };
    result.map_err(|error| format_anyhow_error(&error))
}

async fn test_chat_compatible_model(
    label: &str,
    config: DispatcherModelConfig,
    enable_multimodal: bool,
) -> Result<String> {
    test_required_model_config(label, &config)?;
    let model_name = config.model.trim().to_string();
    let spec = DispatcherModelConfig {
        max_tokens: Some(64),
        ..config
    };
    let (preamble, messages) = build_test_messages(enable_multimodal);
    let response = chat_completion(&spec, preamble.as_deref(), messages, 0.0)
        .await
        .with_context(|| format!("{label} 测试请求失败（模型 {model_name}）"))?;
    let content = response.trim().to_string();
    if content.is_empty() {
        anyhow::bail!("{label}（{model_name}）返回空内容");
    }
    if enable_multimodal {
        Ok(format!(
            "{label} ok（{model_name}，含图片多模态调用）：{content}"
        ))
    } else {
        Ok(format!("{label} ok（{model_name}）：{content}"))
    }
}

/// Build the test message list. For vision-capable models the user message
/// embeds a small inline PNG so the multimodal `image_url` path is actually
/// exercised — a text-only model misconfigured as the vision model will then
/// fail here (HTTP 400 / `unknown variant image_url`) instead of silently
/// passing and crashing vision tools at runtime.
fn build_test_messages(enable_multimodal: bool) -> (Option<String>, Vec<ChatMessage>) {
    if !enable_multimodal {
        return (
            Some("只输出 pong。".to_string()),
            vec![ChatMessage::user("ping")],
        );
    }
    (
        Some("你是模型连通性测试器，只对图片中的颜色做最简短回答。".to_string()),
        vec![ChatMessage::user_parts(vec![
            serde_json::json!({ "type": "text", "text": "这是一张测试图片，请用一个词描述其中主要的颜色。" }),
            serde_json::json!({
                "type": "image_url",
                "image_url": { "url": TEST_PNG_DATA_URL }
            }),
        ])],
    )
}

/// 64x64 red PNG (data URL). Kept small to minimize request size, but every
/// side exceeds the minimum image dimension enforced by some providers (e.g.
/// Aliyun DashScope rejects images with width/height <= 10px).
const TEST_PNG_DATA_URL: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLep8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyIPanc8OLDQitxAAAAAElFTkSuQmCC";

/// 512x512 red PNG (data URL): 图片编辑模型测试的输入图。编辑类模型常要求
/// 输入分辨率 ≥256px（高于视觉问答的 10px 下限），64px 会被拒参数。
const EDIT_TEST_PNG_DATA_URL: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAIAAAB7GkOtAAAFl0lEQVR42u3VMQ0AAAjAsPk3DR54aVIFe9YUAA9JAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAGAAEgAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAAASABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABACABgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAgAFIAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAAEgAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAYAAAGAAABgCAAQBgAAAYAAAGAIABAGAAABgAAAYAgAEAYAAAGAAABgCAAQBgAAAYAABHCwofO8XPBui2AAAAAElFTkSuQmCC";

/// 真实生成一次，测试完成后不下载产物。
async fn test_image_model(
    config: DispatcherModelConfig,
    edit: bool,
    timeout: u64,
) -> Result<String> {
    let label = if edit { "图片编辑" } else { "图片生成" };
    test_required_model_config(label, &config)?;
    let (content, parameters) = if edit {
        (
            serde_json::json!([{"image":EDIT_TEST_PNG_DATA_URL},{"text":"输出一张纯色图片。"}]),
            serde_json::json!({"n":1,"size":"1024*1024"}),
        )
    } else {
        (
            serde_json::json!([{"text":"输出一张纯色图片。"}]),
            serde_json::json!({"prompt_extend":true}),
        )
    };
    let response = image_api::request_image(&config, content, parameters, timeout).await?;
    let size = response
        .dimensions
        .map(|(w, h)| format!("（{w}×{h}）"))
        .unwrap_or_default();
    Ok(format!("{label}测试成功，已生成测试图{size}"))
}

fn test_required_model_config(label: &str, config: &DispatcherModelConfig) -> Result<()> {
    if config.url.trim().is_empty() {
        anyhow::bail!("{label} URL 未配置（请在 API Base URL 中填入服务商端点地址）");
    }
    if config.api_key.trim().is_empty() {
        anyhow::bail!("{label} API Key 未配置（请在 API Key 中填入服务商提供的密钥）");
    }
    if config.model.trim().is_empty() {
        anyhow::bail!("{label} 模型名称未配置（请在 Model 中填入具体模型 ID，如 gpt-4o）");
    }
    Ok(())
}
