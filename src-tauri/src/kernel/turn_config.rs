//! 每回合参数拼装器（模型路由、`SubmitTurn.mcp_servers` 按需工具面、`mcp_meta`、系统提示词与分类工作区）。
//!
//! 核心职责：
//! 1. 按会话类型与分类应用系统提示词、允许工具列表与分类工作目录；
//! 2. 通过 `ToolSurfacePolicy` 将允许工具列表转换为内核 `McpServer.{enabled_tools, disabled_tools}` 快照；
//! 3. 同时合并用户配置的全局/项目外部 MCP 服务器，一并注入 `SubmitTurn` / `ContinueTurn`。

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::agent::chat_workspace::{ensure_workspace, ChatWorkspace};
use crate::agent::config::DispatcherAgentConfig;
use crate::agent::db::settings::active_model;
use crate::agent::db::{AhaSettingsV2, DispatcherDb, DispatcherModelConfig, KernelThreadBinding};
use crate::mcp::McpRegistry;

use super::client::{sanitize_tnbs_token_id, ModelRouteAuth};
use super::proto::v1::McpServer;

pub const BUILTIN_BUSINESS_MCP_NAME: &str = "jk-tools";

pub struct PreparedTurnConfig {
    pub auth: ModelRouteAuth,
    pub model: String,
    pub context_window_tokens: Option<u64>,
    pub mcp_servers: Vec<McpServer>,
    pub mcp_meta: HashMap<String, String>,
    pub skill_paths: Vec<String>,
    pub additional_instructions: Option<String>,
}

/// 为新建线程确定初始工作目录 `cwd`（内核要求必须是已存在目录的绝对路径）。
pub fn prepare_thread_cwd(
    db: &DispatcherDb,
    app_root: &Path,
    kind: &str,
    category_id: Option<&str>,
    project_id: Option<&str>,
) -> Result<(PathBuf, String, String), String> {
    let id = project_id.filter(|s| !s.is_empty());
    if kind != "project" && id.is_some() {
        return Err("非项目会话不能绑定项目 ID".into());
    }
    match kind {
        "project" => {
            let project = id.ok_or("项目会话必须提供项目 ID")?;
            let root =
                crate::project::registered_root(db, project).map_err(|e| format!("{e:#}"))?;
            Ok((root, String::new(), kind.to_owned()))
        }
        "architecture" => {
            let dir = app_root
                .join("architecture-workspaces")
                .join(uuid::Uuid::new_v4().to_string());
            let canonical = ensure_workspace(app_root, &dir)?;
            Ok((
                canonical,
                "__arch_design__".to_string(),
                "architecture".to_string(),
            ))
        }
        "chat" => {
            let cat = category_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("tech")
                .to_string();
            if !cat
                .bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'-' | b'_'))
            {
                return Err("无效的聊天分类 ID".into());
            }
            db.chat_turn_config(&cat).map_err(|e| format!("{e:#}"))?;
            // 每个分类会话统一使用单工作目录（不绑定多工程目录），临时/上传产物落在会话专属目录。
            let dir = app_root.join("chat-workspaces").join(&cat);
            let cwd = ensure_workspace(app_root, &dir)?;
            Ok((cwd, cat, "chat".to_string()))
        }
        _ => Err(format!("未知会话类型：{kind}")),
    }
}

pub fn build_turn_config(
    db: &DispatcherDb,
    agent_config: &DispatcherAgentConfig,
    mcp_registry: &McpRegistry,
    business_mcp: (&str, &str),
    binding: &KernelThreadBinding,
    model_library_id: Option<&str>,
) -> Result<PreparedTurnConfig, String> {
    let settings = db
        .get_settings_v2()
        .map_err(|e| format!("读取模型与工具设置失败：{e:#}"))?;

    let thread_id = binding.thread_id.as_str();
    let thread_cwd = Path::new(&binding.cwd);
    let kind = binding.kind.as_str();
    let category_id = binding.category_id.as_str();
    let project_id_for_trace = match kind {
        "project" if binding.project_id.is_empty() => "project",
        "project" => &binding.project_id,
        "architecture" => "architecture.canvas",
        _ if category_id.is_empty() => "chat.default",
        _ => category_id,
    };

    let spec = resolve_turn_model_spec(&settings, kind, model_library_id)?;
    let auth = ModelRouteAuth {
        api_key: spec.api_key,
        gateway_url: spec.url,
        project_id: sanitize_tnbs_token_id(project_id_for_trace),
    };

    let (allowed_tools, system_prompt) = turn_tools_and_prompt(db, &settings, kind, category_id)?;
    let session_temp_dir = ensure_workspace(
        &agent_config.root_dir,
        &ChatWorkspace::session_directory(&agent_config.root_dir, thread_id),
    )?;
    let mcp_servers = assemble_turn_mcp_servers(
        mcp_registry,
        business_mcp,
        kind,
        thread_cwd,
        Some(&allowed_tools),
    )?;

    let mut mcp_meta = HashMap::from([
        ("workspace_id".into(), thread_id.to_string()),
        (
            "session_root".into(),
            session_temp_dir.to_string_lossy().into_owned(),
        ),
        (
            "extra_allowed_dirs".into(),
            serde_json::to_string(&[thread_cwd])
                .map_err(|e| format!("序列化会话授权目录失败：{e}"))?,
        ),
    ]);
    if !category_id.is_empty() {
        mcp_meta.insert("category_id".to_string(), category_id.to_string());
    }

    // Skills 目录（若存在 ~/.jkcodingagent/skills 则自动挂载）
    let mut skill_paths = Vec::new();
    let skills_dir = agent_config.root_dir.join("skills");
    if skills_dir.is_dir() {
        let canonical = skills_dir
            .canonicalize()
            .map_err(|e| format!("解析技能目录失败：{e}"))?;
        skill_paths.push(canonical.to_string_lossy().into_owned());
    }

    // 快照、附件等用户内容只放在消息里。系统提示仅叠加分类指令与会话目录。
    let additional_instructions = (kind == "chat").then(|| {
        let prompt = system_prompt.trim();
        let directory = format!("会话专属临时与上传目录：{}", session_temp_dir.display());
        if prompt.is_empty() {
            directory
        } else {
            format!("{prompt}\n\n{directory}")
        }
    });

    Ok(PreparedTurnConfig {
        auth,
        model: spec.model,
        context_window_tokens: spec.context_window.filter(|&v| v > 0).map(u64::from),
        mcp_servers,
        mcp_meta,
        skill_paths,
        additional_instructions,
    })
}

pub(crate) fn turn_tools_and_prompt(
    db: &DispatcherDb,
    settings: &AhaSettingsV2,
    kind: &str,
    category_id: &str,
) -> Result<(Vec<String>, String), String> {
    Ok(match kind {
        "chat" if !category_id.is_empty() => db
            .chat_turn_config(category_id)
            .map_err(|e| format!("{e:#}"))?,
        "chat" => (settings.chat.allowed_tools.clone(), String::new()),
        "project" => (settings.project.allowed_tools.clone(), String::new()),
        "architecture" => (Vec::new(), String::new()),
        _ => return Err(format!("未知会话类型：{kind}")),
    })
}

fn resolve_turn_model_spec(
    settings: &AhaSettingsV2,
    kind: &str,
    model_library_id: Option<&str>,
) -> Result<DispatcherModelConfig, String> {
    let defaults = match kind {
        "project" => active_model(&settings.project.chat_model_configs),
        "architecture" => active_model(&settings.shared.vision_model_configs)
            .or_else(|| active_model(&settings.chat.chat_model_configs)),
        "chat" => active_model(&settings.chat.chat_model_configs),
        _ => return Err(format!("未知会话类型：{kind}")),
    };
    let selected = model_library_id
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .or_else(|| {
            defaults
                .map(|config| config.library_id.as_str())
                .filter(|id| !id.is_empty())
        });
    let config = if let Some(id) = selected {
        let entry = settings
            .model_library
            .iter()
            .find(|e| e.id == id && e.enabled)
            .ok_or_else(|| format!("所选模型已停用或不存在，请重新选择：{id}"))?;
        if entry.category != "text" && !(kind == "architecture" && entry.category == "vision") {
            return Err("模型类型不适用于当前会话".into());
        }
        let provider = crate::agent::db::settings::find_enabled_provider(
            &settings.model_providers,
            &entry.provider_id,
        )
        .ok_or_else(|| format!("模型所属服务商已停用或不存在，请重新选择：{id}"))?;
        DispatcherModelConfig::from_provider_entry(provider, entry)
    } else {
        defaults
            .cloned()
            .ok_or_else(|| "请先在设置中为当前会话配置模型".to_string())?
    };
    if config.model.trim().is_empty() {
        return Err("模型名称不能为空，请在设置中补全模型配置".into());
    }
    Ok(config)
}

mod mcp;
pub(super) use mcp::assemble_turn_mcp_servers;
#[cfg(test)]
use mcp::sanitize_mcp_server_name;
#[cfg(test)]
mod tests;
