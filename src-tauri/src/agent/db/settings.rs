//! Aha 智能体设置：dispatcher_settings（共享/项目/聊天上下文配置）的读写。

use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::DispatcherDb;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DispatcherModelConfig {
    pub url: String,
    pub api_key: String,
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

    /// 库引用解析：引用条目从库回填凭据与容量；引用指向的条目缺失或停用时
    /// 一并清空，由运行入口的完整性校验显式报错。
    fn resolve_from_library(&mut self, library: &[ModelLibraryEntry]) {
        if self.library_id.trim().is_empty() {
            return;
        }
        match library
            .iter()
            .find(|entry| entry.id == self.library_id && entry.enabled)
        {
            Some(entry) => {
                self.url = entry.url.trim().to_string();
                self.api_key = entry.api_key.trim().to_string();
                self.model = entry.model.trim().to_string();
                self.max_tokens = entry.max_tokens;
                self.context_window = entry.context_window;
            }
            None => {
                self.url.clear();
                self.api_key.clear();
                self.model.clear();
                self.max_tokens = None;
                self.context_window = None;
            }
        }
    }
}

fn resolve_model_configs_from_library(
    configs: Vec<DispatcherModelConfig>,
    library: &[ModelLibraryEntry],
) -> Vec<DispatcherModelConfig> {
    configs
        .into_iter()
        .map(|mut config| {
            config.resolve_from_library(library);
            config
        })
        .collect()
}

/// 引用条目剥离解析出的凭据与容量：落库只保留 library_id + active
/// （容量与凭据同规则，读取时由库条目回填，防止槽位漂移）。
fn strip_library_config_credentials(mut config: DispatcherModelConfig) -> DispatcherModelConfig {
    if !config.library_id.trim().is_empty() {
        config.url.clear();
        config.api_key.clear();
        config.model.clear();
        config.max_tokens = None;
        config.context_window = None;
    }
    config
}

fn strip_library_credentials(configs: Vec<DispatcherModelConfig>) -> Vec<DispatcherModelConfig> {
    configs
        .into_iter()
        .map(strip_library_config_credentials)
        .collect()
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
#[serde(rename_all = "camelCase")]
pub struct AhaContextConfig {
    #[serde(default)]
    pub chat_model_configs: Vec<DispatcherModelConfig>,
    #[serde(default)]
    pub summary_model_configs: Vec<DispatcherModelConfig>,
    #[serde(default)]
    pub allowed_tools: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AhaSharedModels {
    #[serde(default)]
    pub vision_model_configs: Vec<DispatcherModelConfig>,
    #[serde(default)]
    pub image_model_configs: Vec<DispatcherModelConfig>,
    #[serde(default)]
    pub image_edit_model_configs: Vec<DispatcherModelConfig>,
    #[serde(default)]
    pub asr_model_configs: Vec<DispatcherModelConfig>,
    #[serde(default)]
    pub tts_model_configs: Vec<DispatcherModelConfig>,
    #[serde(default)]
    pub embedding_model_configs: Vec<DispatcherModelConfig>,
}

/// 图片生成/编辑工具的运行期凭据（active 条目；库引用已在 get_settings_v2
/// 读取路径解析为完整凭据）。edit_model 仅补充编辑用途的模型名——生成与
/// 编辑共用 image_model_configs 的网关与密钥（见 builtin/image_edit.rs）。
#[derive(Debug, Clone, Default)]
pub(crate) struct ImageModelCredentials {
    pub url: String,
    pub api_key: String,
    pub model: String,
    pub edit_model: String,
}

impl AhaSharedModels {
    pub(crate) fn image_model_credentials(&self) -> ImageModelCredentials {
        fn active(configs: &[DispatcherModelConfig]) -> Option<&DispatcherModelConfig> {
            configs
                .iter()
                .find(|config| config.active)
                .or_else(|| configs.first())
        }
        let mut credentials = ImageModelCredentials::default();
        if let Some(config) = active(&self.image_model_configs) {
            credentials.url = config.url.trim().to_string();
            credentials.api_key = config.api_key.trim().to_string();
            credentials.model = config.model.trim().to_string();
        }
        if let Some(config) = active(&self.image_edit_model_configs) {
            credentials.edit_model = config.model.trim().to_string();
        }
        credentials
    }
}

/// 分类模型库条目：按模型调用方式（text/vision/image/...）分类，
/// 每个条目独立持有 url/apiKey/model 与容量（maxTokens/contextWindow），
/// 供「模型用途」页按分类引用——容量与凭据一样以库条目为唯一权威源。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelLibraryEntry {
    pub id: String,
    pub category: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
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

fn normalized_library_entries(library: &[ModelLibraryEntry]) -> Vec<ModelLibraryEntry> {
    library
        .iter()
        .map(|entry| ModelLibraryEntry {
            max_tokens: normalize_capacity(entry.max_tokens, ENTRY_MAX_TOKENS_RANGE),
            context_window: normalize_capacity(entry.context_window, ENTRY_CONTEXT_WINDOW_RANGE),
            ..entry.clone()
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AhaSettingsV2 {
    /// 整对象 JSON 落库（v12 起）：字段级 serde default 兜底历史/手改数据
    /// 的缺字段，不因单字段缺失拒绝整份设置。
    #[serde(default)]
    pub shared: AhaSharedModels,
    #[serde(default)]
    pub project: AhaContextConfig,
    #[serde(default)]
    pub chat: AhaContextConfig,
    #[serde(default)]
    pub model_library: Vec<ModelLibraryEntry>,
    /// 图片工具的用户默认超时（秒）：作用于 generate_image / edit_image / fetch_image，
    /// 由业务工具内部 HTTP 预算消费（区间见 `tool_policy::call_timeout_range`）。
    /// 前端 src/types/chat.ts 的 ToolTimeoutSettings 手工同步。
    #[serde(default)]
    pub tool_timeouts: ToolTimeoutSettings,
    /// 外观主题偏好（system / light / dark）。应用级偏好，随设置统一存取；
    /// 前端 `lib/theme.ts` 据此切换根节点 `.dark` 类。
    #[serde(default = "default_theme_preference")]
    pub theme: String,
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

impl ToolTimeoutSettings {
    /// 越界键剥离：各键对照 `tool_policy` 的声明区间常量。
    fn normalized(self) -> Self {
        fn within(value: Option<u32>, range: (u64, u64)) -> Option<u32> {
            value.filter(|secs| u64::from(*secs) >= range.0 && u64::from(*secs) <= range.1)
        }
        use crate::agent::tool_policy::{
            FETCH_IMAGE_CALL_TIMEOUT_RANGE, IMAGE_TOOL_CALL_TIMEOUT_RANGE,
        };
        Self {
            generate_image_secs: within(self.generate_image_secs, IMAGE_TOOL_CALL_TIMEOUT_RANGE),
            edit_image_secs: within(self.edit_image_secs, IMAGE_TOOL_CALL_TIMEOUT_RANGE),
            fetch_image_secs: within(self.fetch_image_secs, FETCH_IMAGE_CALL_TIMEOUT_RANGE),
        }
    }
}

fn default_theme_preference() -> String {
    "system".to_string()
}

/// 手写 Default：主题偏好回落 `system` 而非空串——serde 的
/// `default = "default_theme_preference"` 只在反序列化生效，derive Default
/// 会给出 `theme = ""` 的非法值（无设置行时 `get_settings_v2` 走此路径）。
impl Default for AhaSettingsV2 {
    fn default() -> Self {
        Self {
            shared: AhaSharedModels::default(),
            project: AhaContextConfig::default(),
            chat: AhaContextConfig::default(),
            model_library: Vec::new(),
            tool_timeouts: ToolTimeoutSettings::default(),
            theme: default_theme_preference(),
        }
    }
}

/// 主题偏好规范化：仅接受 system / light / dark，其余回落 system
/// （与前端 `normalizeThemePreference` 语义一致）。
fn normalize_theme_preference(raw: &str) -> String {
    match raw.trim() {
        value @ ("system" | "light" | "dark") => value.to_string(),
        _ => default_theme_preference(),
    }
}

impl AhaSettingsV2 {
    /// 全部用途槽位的可变引用：规范化与库回填按槽位统一处理，
    /// 不再逐槽位手写展开。
    fn model_config_slots_mut(&mut self) -> impl Iterator<Item = &mut Vec<DispatcherModelConfig>> {
        let AhaSettingsV2 {
            shared,
            project,
            chat,
            ..
        } = self;
        [
            &mut shared.vision_model_configs,
            &mut shared.image_model_configs,
            &mut shared.image_edit_model_configs,
            &mut shared.asr_model_configs,
            &mut shared.tts_model_configs,
            &mut shared.embedding_model_configs,
            &mut project.chat_model_configs,
            &mut project.summary_model_configs,
            &mut chat.chat_model_configs,
            &mut chat.summary_model_configs,
        ]
        .into_iter()
    }

    /// 库引用解析：所有用途槽位从库条目回填凭据与容量（读取路径）。
    /// 引用指向的条目缺失或停用时一并清空，由运行入口的完整性校验显式报错。
    pub(crate) fn resolve_library_references(&mut self) {
        let library = self.model_library.clone();
        for slot in self.model_config_slots_mut() {
            *slot = resolve_model_configs_from_library(std::mem::take(slot), &library);
        }
    }

    /// 读取侧防御性规范化（与保存端语义对称）：历史/手改库中的脏值不流入运行期。
    fn normalize(&mut self) {
        for context in [&mut self.project, &mut self.chat] {
            crate::agent::tools_core::surface::normalize_tool_names(&mut context.allowed_tools);
        }
        for slot in self.model_config_slots_mut() {
            *slot = normalize_model_configs(std::mem::take(slot));
        }
        self.model_library = normalized_library_entries(&self.model_library);
        self.tool_timeouts = std::mem::take(&mut self.tool_timeouts).normalized();
        self.theme = normalize_theme_preference(&self.theme);
    }

    /// 保存前统一规范化 + 落库形态（strip 库引用凭据），确保与读取端语义
    /// 对称：全部槽位 normalize（trim、过滤空条目、active 唯一化）→ 引用
    /// 条目剥离凭据与容量（DB 只存 libraryId），规范化主题与库条目容量。
    fn normalized_stored(&self) -> AhaSettingsV2 {
        let mut stored = self.clone();
        stored.normalize();
        for slot in stored.model_config_slots_mut() {
            *slot = strip_library_credentials(std::mem::take(slot));
        }
        stored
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
        let stored = settings.normalized_stored();
        let json = serde_json::to_string(&stored).context("serialize dispatcher settings json")?;
        self.conn()?
            .execute(
                "INSERT INTO dispatcher_settings (id, settings_json)
                 VALUES ('default', ?1)
                 ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json",
                params![&json],
            )
            .context("save dispatcher settings")?;
        // 返回读取口径的结果（库引用回填凭据与容量），与 get_settings_v2 对称：
        // 前端保存成功后直接以返回值回写本地状态，若返回落库剥离形态（引用
        // 槽位凭据为空），用途页会把生效绑定误判为「条目已停用或不在模型库
        // 中」（getPurposeBinding 要求 url 非空）。
        let mut resolved = stored;
        resolved.resolve_library_references();
        Ok(resolved)
    }
}

#[cfg(test)]
mod tests;
