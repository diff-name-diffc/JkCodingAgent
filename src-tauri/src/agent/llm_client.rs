//! 轻量化 OpenAI 兼容 HTTP 客户端，仅供宿主自身的辅助能力使用：
//! - Git 提交信息生成（`scm/git/commit_message.rs`）
//! - 模型列表拉取与连通性测试（`agent/commands/model_commands.rs`）
//! - 命令安全审查（`agent/ssh_review.rs`）
//! - Python Runner 运行结果教学解释（`python_runner.rs`）
//!
//! 会话内的模型对话与多轮工具循环全部由 `tnbs-agent` 内核执行。

use std::time::Duration;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::agent::config::DispatcherAgentConfig;
use crate::agent::db::{AgentContext, AhaSettingsV2};

const LLM_HTTP_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone)]
pub struct PurposeModelSpec {
    pub api_key: String,
    pub api_base: String,
    pub model: String,
    pub max_tokens: Option<u64>,
    pub context_window: Option<u64>,
    pub temperature: f64,
    pub enable_thinking: bool,
}

impl PurposeModelSpec {
    pub fn is_configured(&self) -> bool {
        !self.api_key.trim().is_empty()
    }
}

#[derive(Debug, Clone)]
pub struct PurposeModelSpecs {
    pub chat: PurposeModelSpec,
    pub vision: Option<PurposeModelSpec>,
}

pub fn resolve_purpose_specs(
    settings: &AhaSettingsV2,
    context: AgentContext,
    config: &DispatcherAgentConfig,
) -> PurposeModelSpecs {
    let ctx_config = match context {
        AgentContext::Project => &settings.project,
        AgentContext::Chat => &settings.chat,
    };
    let active_chat = ctx_config
        .chat_model_configs
        .iter()
        .find(|c| c.active)
        .or_else(|| ctx_config.chat_model_configs.first());
    let active_vision = settings
        .shared
        .vision_model_configs
        .iter()
        .find(|c| c.active)
        .or_else(|| settings.shared.vision_model_configs.first());

    let temperature = f64::from(config.temperature);
    let chat = match active_chat {
        Some(entry) => PurposeModelSpec {
            api_key: entry.api_key.clone(),
            api_base: entry.url.clone(),
            model: entry.model.clone(),
            max_tokens: entry.max_tokens.map(u64::from),
            context_window: entry.context_window.map(u64::from),
            temperature,
            enable_thinking: true,
        },
        None => PurposeModelSpec {
            api_key: String::new(),
            api_base: String::new(),
            model: String::new(),
            max_tokens: None,
            context_window: None,
            temperature,
            enable_thinking: true,
        },
    };

    let vision = active_vision.and_then(|entry| {
        if entry.model.trim().is_empty() {
            return None;
        }
        Some(PurposeModelSpec {
            api_key: if entry.api_key.is_empty() {
                chat.api_key.clone()
            } else {
                entry.api_key.clone()
            },
            api_base: if entry.url.is_empty() {
                chat.api_base.clone()
            } else {
                entry.url.clone()
            },
            model: entry.model.clone(),
            max_tokens: entry.max_tokens.map(u64::from),
            context_window: entry.context_window.map(u64::from),
            temperature,
            enable_thinking: true,
        })
    });

    PurposeModelSpecs { chat, vision }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: Value,
}

impl ChatMessage {
    pub fn system(text: impl Into<String>) -> Self {
        Self {
            role: "system".to_string(),
            content: Value::String(text.into()),
        }
    }

    pub fn user(text: impl Into<String>) -> Self {
        Self {
            role: "user".to_string(),
            content: Value::String(text.into()),
        }
    }

    pub fn user_parts(parts: Vec<Value>) -> Self {
        Self {
            role: "user".to_string(),
            content: Value::Array(parts),
        }
    }
}

#[derive(Debug, Clone)]
pub struct CompletionResult {
    pub text: String,
}

fn normalized_base(api_base: &str) -> String {
    api_base.trim().trim_end_matches('/').to_string()
}

pub fn http_client(timeout: Duration) -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(timeout)
        .build()
        .context("创建 HTTP 客户端失败")
}

/// 单轮 OpenAI 兼容 `/chat/completions` 调用。
pub async fn chat_completion(
    spec: &PurposeModelSpec,
    system: Option<&str>,
    messages: Vec<ChatMessage>,
    max_tokens_override: Option<u64>,
) -> Result<CompletionResult> {
    if !spec.is_configured() {
        anyhow::bail!("模型 API Key 未配置");
    }
    let endpoint = format!("{}/chat/completions", normalized_base(&spec.api_base));
    let mut all_messages = Vec::with_capacity(messages.len() + 1);
    if let Some(sys) = system.map(str::trim).filter(|s| !s.is_empty()) {
        all_messages.push(ChatMessage::system(sys));
    }
    all_messages.extend(messages);

    let mut body = json!({
        "model": spec.model,
        "messages": all_messages,
        "temperature": spec.temperature,
        "stream": false,
    });
    if let Some(max_tokens) = max_tokens_override.or(spec.max_tokens) {
        body["max_tokens"] = json!(max_tokens);
    }
    if !spec.enable_thinking {
        body["enable_thinking"] = json!(false);
    }

    let client = http_client(LLM_HTTP_TIMEOUT)?;
    let resp = client
        .post(&endpoint)
        .bearer_auth(&spec.api_key)
        .json(&body)
        .send()
        .await
        .with_context(|| format!("请求模型接口失败：{endpoint}"))?;

    let status = resp.status();
    let text = resp.text().await.context("读取模型响应正文失败")?;
    if !status.is_success() {
        anyhow::bail!("模型接口返回 HTTP {status}：{text}");
    }

    let parsed: Value =
        serde_json::from_str(&text).with_context(|| format!("解析模型响应 JSON 失败：{text}"))?;
    let content = parsed
        .pointer("/choices/0/message/content")
        .and_then(|value| match value {
            Value::String(s) => Some(s.clone()),
            Value::Array(items) => {
                let mut out = String::new();
                for item in items {
                    if let Some(part) = item.get("text").and_then(Value::as_str) {
                        out.push_str(part);
                    }
                }
                Some(out)
            }
            _ => None,
        })
        .unwrap_or_default();

    Ok(CompletionResult { text: content })
}

/// 从 OpenAI 兼容 `/models` 拉取模型 ID 列表。
pub async fn fetch_models(api_base: &str, api_key: &str) -> Result<Vec<String>> {
    let base = normalized_base(api_base);
    if base.is_empty() {
        anyhow::bail!("API Base URL 不能为空");
    }
    let endpoint = format!("{base}/models");
    let client = http_client(Duration::from_secs(30))?;
    let mut req = client.get(&endpoint);
    if !api_key.trim().is_empty() {
        req = req.bearer_auth(api_key.trim());
    }
    let resp = req
        .send()
        .await
        .with_context(|| format!("拉取模型列表失败：{endpoint}"))?;
    let status = resp.status();
    let text = resp.text().await.context("读取模型列表响应失败")?;
    if !status.is_success() {
        anyhow::bail!("拉取模型列表返回 HTTP {status}：{text}");
    }
    let parsed: Value = serde_json::from_str(&text).context("解析模型列表 JSON 失败")?;
    let mut ids: Vec<String> = parsed
        .get("data")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("id").and_then(Value::as_str).map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    ids.sort();
    ids.dedup();
    Ok(ids)
}
