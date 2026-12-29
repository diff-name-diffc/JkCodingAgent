//! Aha 智能体设置：dispatcher_settings（共享/项目/聊天上下文配置）的读写。

use std::collections::HashSet;
use std::hash::{Hash, Hasher};

use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::DispatcherDb;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DispatcherModelConfig {
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
    #[serde(default = "default_model_config_active")]
    pub active: bool,
    /// 模型库引用：非空时 url/api_key/model 运行期由库条目解析（读取时回填、
    /// 保存时剥离），消除「库条目更新、用途槽位保留旧凭据」的漂移。
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub library_id: String,
    /// 输出预算（请求体 max_tokens）与上下文窗口容量（tokens）：与凭据同规则，
    /// 运行期由引用库条目回填（读取回填、保存剥离），库条目为唯一权威源。
    /// max_tokens 为 None 时请求体完全省略该字段，由服务端默认预算接管。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u32>,
}

fn default_model_config_active() -> bool {
    true
}

impl DispatcherModelConfig {
    fn trimmed(self) -> Self {
        Self {
            url: self.url.trim().to_string(),
            api_key: self.api_key.trim().to_string(),
            model: self.model.trim().to_string(),
            active: self.active,
            library_id: self.library_id.trim().to_string(),
            max_tokens: self.max_tokens,
            context_window: self.context_window,
        }
    }

    fn is_empty(&self) -> bool {
        self.library_id.trim().is_empty()
            && self.url.trim().is_empty()
            && self.api_key.trim().is_empty()
            && self.model.trim().is_empty()
    }

    /// 库引用解析：引用模型条目从所属服务商回填 url/apiKey、从条目回填模型名与容量；
    /// 条目、服务商缺失或任一停用时一并清空，由运行入口的完整性校验显式报错。
    fn resolve_from_library(&mut self, library: &[ModelLibraryEntry], providers: &[ModelProvider]) {
        if self.library_id.trim().is_empty() {
            return;
        }
        let active = self.active;
        let resolved = library
            .iter()
            .find(|entry| entry.id == self.library_id && entry.enabled)
            .and_then(|entry| {
                find_enabled_provider(providers, &entry.provider_id)
                    .map(|provider| (provider, entry))
            });
        match resolved {
            Some((provider, entry)) => {
                *self = Self::from_provider_entry(provider, entry);
                self.active = active;
            }
            None => {
                *self = Self {
                    active,
                    library_id: std::mem::take(&mut self.library_id),
                    ..Default::default()
                };
            }
        }
    }
}

impl DispatcherModelConfig {
    pub(crate) fn from_provider_entry(provider: &ModelProvider, entry: &ModelLibraryEntry) -> Self {
        Self {
            library_id: entry.id.clone(),
            active: true,
            url: provider.url.trim().to_owned(),
            api_key: provider.api_key.trim().to_owned(),
            model: entry.model.trim().to_owned(),
            max_tokens: entry.max_tokens,
            context_window: entry.context_window,
        }
    }
}

pub(crate) fn find_enabled_provider<'a>(
    providers: &'a [ModelProvider],
    id: &str,
) -> Option<&'a ModelProvider> {
    let id = id.trim();
    if id.is_empty() {
        return None;
    }
    providers
        .iter()
        .find(|provider| provider.id == id && provider.enabled)
}

pub(crate) fn active_model(configs: &[DispatcherModelConfig]) -> Option<&DispatcherModelConfig> {
    configs
        .iter()
        .find(|config| config.active)
        .or_else(|| configs.first())
}

fn normalize_model_configs(configs: Vec<DispatcherModelConfig>) -> Vec<DispatcherModelConfig> {
    let mut normalized = configs
        .into_iter()
        .map(DispatcherModelConfig::trimmed)
        .filter(|config| !config.is_empty())
        .collect::<Vec<_>>();

    if let Some(active_index) = normalized.iter().position(|config| config.active) {
        for (index, config) in normalized.iter_mut().enumerate() {
            config.active = index == active_index;
        }
    } else if let Some(first) = normalized.first_mut() {
        first.active = true;
    }
    normalized
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ChatConfig {
    pub chat_model_configs: Vec<DispatcherModelConfig>,
    pub allowed_tools: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ProjectConfig {
    pub chat_model_configs: Vec<DispatcherModelConfig>,
    pub summary_model_configs: Vec<DispatcherModelConfig>,
    pub allowed_tools: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AhaSharedModels {
    pub vision_model_configs: Vec<DispatcherModelConfig>,
    pub image_model_configs: Vec<DispatcherModelConfig>,
    pub image_edit_model_configs: Vec<DispatcherModelConfig>,
}

impl AhaSharedModels {
    /// 编辑未单独绑定时沿用生成条目。已绑定的编辑模型即使停用，也不能混用其他条目的凭据。
    pub(crate) fn image_model(&self, tool: &str) -> Option<&DispatcherModelConfig> {
        match tool {
            "edit_image" if !self.image_edit_model_configs.is_empty() => {
                active_model(&self.image_edit_model_configs)
            }
            "edit_image" | "generate_image" => active_model(&self.image_model_configs),
            _ => None,
        }
    }
}

/// 模型服务商：持有共享的 url/apiKey 与启停状态，一个服务商下可挂多个模型条目。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelProvider {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_library_entry_enabled")]
    pub enabled: bool,
}

/// 分类模型条目：通过 `providerId` 引用服务商获取凭据，自身持有模型名、分类、
/// 启停与容量（maxTokens/contextWindow）。`url`/`api_key` 仅用于兼容旧配置读取，
/// 迁移到服务商后即清空，不再落库。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelLibraryEntry {
    pub id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub provider_id: String,
    pub category: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub url: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub alias: String,
    #[serde(default = "default_library_entry_enabled")]
    pub enabled: bool,
    /// 输出预算（请求体 max_tokens）。None → 请求时省略该字段，由服务端默认预算接管。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u32>,
    /// 上下文窗口容量（tokens）。None → 请求内核时省略 context_window_tokens，
    /// 由内核使用模型默认窗口。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u32>,
}

fn default_library_entry_enabled() -> bool {
    true
}

/// 容量字段合法区间（与前端 ModelEntryCard 数字输入约束一致）：
/// 输出预算对齐子智能体 max_output_tokens 的既有校验先例。
const ENTRY_MAX_TOKENS_RANGE: (u32, u32) = (1024, 1_048_576);
const ENTRY_CONTEXT_WINDOW_RANGE: (u32, u32) = (1024, 100_000_000);

/// 容量归一化（服务端防线）：越界值视同未配置（None），避免异常输入
/// 把请求预算或裁剪阈值推到不可用区间。
fn normalize_capacity(value: Option<u32>, (min, max): (u32, u32)) -> Option<u32> {
    value.filter(|v| *v >= min && *v <= max)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AhaSettingsV2 {
    pub shared: AhaSharedModels,
    pub project: ProjectConfig,
    pub chat: ChatConfig,
    pub model_providers: Vec<ModelProvider>,
    pub model_library: Vec<ModelLibraryEntry>,
    pub tool_timeouts: ToolTimeoutSettings,
}

fn migrate_legacy_model_entries(
    library: &mut [ModelLibraryEntry],
    providers: &mut Vec<ModelProvider>,
) {
    for entry in library.iter_mut() {
        if !entry.provider_id.trim().is_empty() {
            entry.url.clear();
            entry.api_key.clear();
            continue;
        }
        let url = entry.url.trim().to_owned();
        let api_key = entry.api_key.trim().to_owned();
        if url.is_empty() && api_key.is_empty() {
            continue;
        }
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        url.hash(&mut hasher);
        api_key.hash(&mut hasher);
        let provider_id = format!("provider-{:016x}", hasher.finish());
        if !providers.iter().any(|provider| provider.id == provider_id) {
            providers.push(ModelProvider {
                id: provider_id.clone(),
                name: provider_name_from_url(&url),
                url: url.clone(),
                api_key: api_key.clone(),
                enabled: true,
            });
        }
        entry.provider_id = provider_id;
        entry.url.clear();
        entry.api_key.clear();
    }
}

fn provider_name_from_url(url: &str) -> String {
    let without_scheme = url.split_once("://").map_or(url, |(_, rest)| rest);
    let authority = without_scheme.split(['/', '?', '#']).next().unwrap_or("");
    let host_port = authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host)
        .trim();
    if host_port.is_empty() {
        "迁移的服务商".to_string()
    } else {
        host_port.to_string()
    }
}

fn normalize_providers(providers: &mut Vec<ModelProvider>) {
    let mut seen = HashSet::new();
    providers.retain_mut(|provider| {
        provider.id = provider.id.trim().to_string();
        provider.name = provider.name.trim().to_string();
        provider.url = provider.url.trim().to_string();
        provider.api_key = provider.api_key.trim().to_string();
        !provider.id.is_empty() && seen.insert(provider.id.clone())
    });
}

/// 白名单工具的用户配置默认超时（秒）。未配置（None）= 用策略表默认；
/// 越界值在归一化时视同未配置（与库条目容量的 `normalize_capacity` 同
/// 语义——宁可回退默认也不静默夹紧用户的显式输入）。
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolTimeoutSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generate_image_secs: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edit_image_secs: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fetch_image_secs: Option<u32>,
}

impl AhaSettingsV2 {
    // 同时借用模型库、服务商与用途槽位，解析时不复制整份凭据。
    fn model_slots(
        &mut self,
    ) -> (
        &[ModelLibraryEntry],
        &[ModelProvider],
        [&mut Vec<DispatcherModelConfig>; 6],
    ) {
        (
            &self.model_library,
            &self.model_providers,
            [
                &mut self.shared.vision_model_configs,
                &mut self.shared.image_model_configs,
                &mut self.shared.image_edit_model_configs,
                &mut self.project.chat_model_configs,
                &mut self.project.summary_model_configs,
                &mut self.chat.chat_model_configs,
            ],
        )
    }

    fn resolve_library_references(&mut self) {
        let (library, providers, slots) = self.model_slots();
        for config in slots.into_iter().flatten() {
            config.resolve_from_library(library, providers);
        }
    }

    /// 保存和读取旧配置共用校验逻辑。清除引用上缓存的凭据，只有读取结果才重新填充。
    fn normalize(&mut self) {
        use crate::agent::tool_policy::{FETCH_TIMEOUT, IMAGE_TIMEOUT};
        use crate::agent::tools_core::surface::normalize_tool_names;
        normalize_tool_names(&mut self.project.allowed_tools);
        normalize_tool_names(&mut self.chat.allowed_tools);
        migrate_legacy_model_entries(&mut self.model_library, &mut self.model_providers);
        normalize_providers(&mut self.model_providers);
        for slot in self.model_slots().2 {
            *slot = normalize_model_configs(std::mem::take(slot));
            for config in slot {
                if !config.library_id.is_empty() {
                    *config = DispatcherModelConfig {
                        library_id: std::mem::take(&mut config.library_id),
                        active: config.active,
                        ..Default::default()
                    };
                }
            }
        }
        for entry in &mut self.model_library {
            entry.provider_id = entry.provider_id.trim().to_string();
            entry.url.clear();
            entry.api_key.clear();
            entry.max_tokens = normalize_capacity(entry.max_tokens, ENTRY_MAX_TOKENS_RANGE);
            entry.context_window =
                normalize_capacity(entry.context_window, ENTRY_CONTEXT_WINDOW_RANGE);
        }
        let timeouts = &mut self.tool_timeouts;
        timeouts.generate_image_secs = IMAGE_TIMEOUT.valid(timeouts.generate_image_secs);
        timeouts.edit_image_secs = IMAGE_TIMEOUT.valid(timeouts.edit_image_secs);
        timeouts.fetch_image_secs = FETCH_TIMEOUT.valid(timeouts.fetch_image_secs);
    }
}

impl DispatcherDb {
    pub fn get_settings_v2(&self) -> Result<AhaSettingsV2> {
        let conn = self.conn()?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT settings_json FROM dispatcher_settings WHERE id = 'default'",
                [],
                |row| row.get(0),
            )
            .optional()
            .context("load dispatcher settings v2")?;
        let Some(raw) = raw else {
            return Ok(AhaSettingsV2::default());
        };
        let mut settings: AhaSettingsV2 = serde_json::from_str(&raw)
            .with_context(|| format!("解析 dispatcher settings json 失败（{} 字节）", raw.len()))?;
        settings.normalize();
        settings.resolve_library_references();
        Ok(settings)
    }

    pub fn save_settings_v2(&self, settings: &AhaSettingsV2) -> Result<AhaSettingsV2> {
        let mut stored = settings.clone();
        stored.normalize();
        let json = serde_json::to_string(&stored).context("serialize dispatcher settings json")?;
        self.conn()?
            .execute(
                "INSERT INTO dispatcher_settings (id, settings_json)
                 VALUES ('default', ?1)
                 ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json",
                params![&json],
            )
            .context("save dispatcher settings")?;
        stored.resolve_library_references();
        Ok(stored)
    }
}

#[cfg(test)]
mod tests;
