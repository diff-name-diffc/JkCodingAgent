//! 每回合参数拼装器（模型路由、`SubmitTurn.mcp_servers` 按需工具面、`mcp_meta`、系统提示词与分类工作区）。
//!
//! 核心职责：
//! 1. 按会话类型与分类应用系统提示词、允许工具列表与分类工作目录；
//! 2. 通过 `ToolSurfacePolicy` 将允许工具列表转换为内核 `McpServer.{enabled_tools, disabled_tools}` 快照；
//! 3. 同时合并用户配置的全局/项目外部 MCP 服务器，一并注入 `SubmitTurn` / `ContinueTurn`。

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::agent::chat_workspace::ChatWorkspace;
use crate::agent::config::DispatcherAgentConfig;
use crate::agent::db::{AgentContext, AhaSettingsV2, DispatcherDb, KernelThreadBinding};
use crate::agent::llm_client::{resolve_purpose_specs, PurposeModelSpec};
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
    project_path: Option<&str>,
) -> Result<(PathBuf, String, String), String> {
    match kind {
        "project" => {
            let raw = project_path
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "项目会话必须提供有效的项目目录路径".to_string())?;
            let canonical = Path::new(raw)
                .canonicalize()
                .map_err(|e| format!("项目目录不存在或无法访问（{raw}）：{e}"))?;
            if !canonical.is_dir() {
                return Err(format!("项目路径不是目录：{}", canonical.display()));
            }
            Ok((canonical, String::new(), "project".to_string()))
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

pub(crate) fn ensure_workspace(app_root: &Path, dir: &Path) -> Result<PathBuf, String> {
    let root = app_root
        .canonicalize()
        .map_err(|e| format!("解析应用目录失败：{e}"))?;
    let expected = root.join(
        dir.strip_prefix(app_root)
            .map_err(|_| "会话目录不在应用目录内")?,
    );
    if crate::shared::path::canonicalize_existing_prefix(dir)? != expected {
        return Err(format!("会话目录不能重定向到其他位置：{}", dir.display()));
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("创建会话目录失败：{e}"))?;
    Ok(expected)
}

pub fn build_turn_config(
    db: &DispatcherDb,
    agent_config: &DispatcherAgentConfig,
    mcp_registry: &McpRegistry,
    business_mcp: (&str, &str),
    binding: &KernelThreadBinding,
    model_library_id: Option<&str>,
    extra_prompt: Option<&str>,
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

    let spec = resolve_turn_model_spec(&settings, agent_config, kind, model_library_id)?;
    let auth = ModelRouteAuth {
        api_key: spec.api_key.clone(),
        gateway_url: spec.api_base.clone(),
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

    // 追加系统提示词（保留内核内置规则，仅叠加分类人设 / 会话临时目录约定 / 架构画板指令）
    let mut prompt_sections = Vec::new();
    if kind == "chat" {
        if !system_prompt.trim().is_empty() {
            prompt_sections.push(system_prompt.trim().to_string());
        }
        prompt_sections.push(format!(
            "会话专属临时与上传目录：{}",
            session_temp_dir.display()
        ));
    }
    if let Some(extra) = extra_prompt.map(str::trim).filter(|s| !s.is_empty()) {
        prompt_sections.push(extra.to_string());
    }
    let additional_instructions = if prompt_sections.is_empty() {
        None
    } else {
        Some(prompt_sections.join("\n\n"))
    };

    Ok(PreparedTurnConfig {
        auth,
        model: spec.model,
        context_window_tokens: spec.context_window.filter(|&v| v > 0),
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
    agent_config: &DispatcherAgentConfig,
    kind: &str,
    model_library_id: Option<&str>,
) -> Result<PurposeModelSpec, String> {
    if let Some(lib_id) = model_library_id.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(entry) = settings
            .model_library
            .iter()
            .find(|e| e.id == lib_id && e.enabled)
        {
            return Ok(PurposeModelSpec {
                api_key: entry.api_key.clone(),
                api_base: entry.url.clone(),
                model: entry.model.clone(),
                max_tokens: entry.max_tokens.map(u64::from),
                context_window: entry.context_window.map(u64::from),
                temperature: f64::from(agent_config.temperature),
                enable_thinking: true,
            });
        }
        return Err(format!("所选模型已停用或不存在，请重新选择：{lib_id}"));
    }

    if kind == "architecture" {
        let specs = resolve_purpose_specs(settings, AgentContext::Chat, agent_config);
        if let Some(vision) = specs.vision {
            return Ok(vision);
        }
        return Ok(specs.chat);
    }

    let ctx = if kind == "project" {
        AgentContext::Project
    } else {
        AgentContext::Chat
    };
    Ok(resolve_purpose_specs(settings, ctx, agent_config).chat)
}

mod mcp;
pub(super) use mcp::assemble_turn_mcp_servers;
#[cfg(test)]
use mcp::sanitize_mcp_server_name;
#[cfg(test)]
mod tests;
