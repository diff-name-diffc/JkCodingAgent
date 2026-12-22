//! 每回合参数拼装器（模型路由、`SubmitTurn.mcp_servers` 按需工具面、`mcp_meta`、系统提示词与分类工作区）。
//!
//! 核心职责：
//! 1. 保持「会话分类 → 独立系统提示词 / 允许工具列表 / 共享工程目录」的既有产品设计；
//! 2. 通过 `ToolSurfacePolicy` 将允许工具列表转换为内核 `McpServer.{enabled_tools, disabled_tools}` 快照；
//! 3. 同时合并用户配置的全局/项目外部 MCP 服务器，一并注入 `SubmitTurn` / `ContinueTurn`。

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use crate::agent::chat_workspace::ChatWorkspace;
use crate::agent::config::DispatcherAgentConfig;
use crate::agent::db::{AgentContext, AhaSettingsV2, DispatcherDb, KernelThreadBinding};
use crate::agent::llm_client::{resolve_purpose_specs, PurposeModelSpec};
use crate::agent::tools_core::{business_tool_catalog, ToolDispatcher, ToolSurfacePolicy};
use crate::mcp::registry::sanitize_tool_name;
use crate::mcp::{McpRegistry, McpScope};

use super::client::{sanitize_tnbs_token_id, ModelRouteAuth};
use super::proto::v1::{mcp_server, McpHttpTransport, McpServer, McpStdioTransport};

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
    _db: &DispatcherDb,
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
            std::fs::create_dir_all(&dir).map_err(|e| format!("创建架构会话工作区失败：{e}"))?;
            let canonical = dir.canonicalize().unwrap_or(dir);
            Ok((
                canonical,
                "__arch_design__".to_string(),
                "architecture".to_string(),
            ))
        }
        _ => {
            let cat = category_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("tech")
                .to_string();
            // 每个分类会话统一使用单工作目录（不绑定多工程目录），临时/上传产物落在会话专属目录。
            let dir = app_root.join("chat-workspaces").join(&cat);
            std::fs::create_dir_all(&dir).map_err(|e| format!("创建分类会话工作区失败：{e}"))?;
            let cwd = dir.canonicalize().unwrap_or(dir);
            Ok((cwd, cat, "chat".to_string()))
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn build_turn_config(
    db: &DispatcherDb,
    agent_config: &DispatcherAgentConfig,
    mcp_registry: &McpRegistry,
    business_mcp_url: &str,
    thread_id: &str,
    thread_cwd: &Path,
    binding: Option<&KernelThreadBinding>,
    model_library_id: Option<&str>,
    extra_prompt: Option<&str>,
) -> Result<PreparedTurnConfig, String> {
    let settings = db
        .get_settings_v2()
        .map_err(|e| format!("读取模型与工具设置失败：{e:#}"))?;

    let kind = binding.map(|b| b.kind.as_str()).unwrap_or("chat");
    let category_id = binding.map(|b| b.category_id.as_str()).unwrap_or("tech");
    let project_id_for_trace = match kind {
        "project" => binding
            .map(|b| b.project_id.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("project"),
        "architecture" => "architecture.canvas",
        _ => {
            if category_id.is_empty() {
                "chat.default"
            } else {
                category_id
            }
        }
    };

    let spec = resolve_turn_model_spec(&settings, agent_config, kind, model_library_id)?;
    let auth = ModelRouteAuth {
        api_key: spec.api_key.clone(),
        gateway_url: spec.api_base.clone(),
        project_id: sanitize_tnbs_token_id(project_id_for_trace),
    };

    // 解析分类级配置（系统提示词 + 允许工具列表 + 共享工程目录）
    let category_cfg = if kind == "chat" {
        db.list_chat_category_agent_configs()
            .ok()
            .and_then(|list| list.into_iter().find(|c| c.category_id == category_id))
    } else {
        None
    };

    let allowed_tools: Option<Vec<String>> = match kind {
        "chat" => Some(
            category_cfg
                .as_ref()
                .map(|c| c.allowed_tools.clone())
                .unwrap_or_else(|| settings.chat.allowed_tools.clone()),
        ),
        "project" => {
            if settings.project.allowed_tools.is_empty() {
                None
            } else {
                Some(settings.project.allowed_tools.clone())
            }
        }
        _ => Some(Vec::new()),
    };

    // 会话独立临时目录（供上传附件、日志快照与 MCP 工具写入）
    let session_temp_dir = ChatWorkspace::session_directory(&agent_config.root_dir, thread_id);
    let _ = std::fs::create_dir_all(&session_temp_dir);
    // 统一单目录模型：无论聊天会话还是工程会话，均仅授权当前线程的单一 cwd，不再叠加多工程目录。
    let extra_dirs: Vec<PathBuf> = vec![thread_cwd.to_path_buf()];

    let mcp_servers = assemble_turn_mcp_servers(
        mcp_registry,
        business_mcp_url,
        kind,
        thread_cwd,
        allowed_tools.as_deref(),
    );

    let mut mcp_meta = HashMap::new();
    mcp_meta.insert("workspace_id".to_string(), thread_id.to_string());
    mcp_meta.insert(
        "session_root".to_string(),
        session_temp_dir.to_string_lossy().into_owned(),
    );
    if let Ok(extra_json) = serde_json::to_string(
        &extra_dirs
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect::<Vec<_>>(),
    ) {
        mcp_meta.insert("extra_allowed_dirs".to_string(), extra_json);
    }
    if !category_id.is_empty() {
        mcp_meta.insert("category_id".to_string(), category_id.to_string());
    }

    // Skills 目录（若存在 ~/.jkcodingagent/skills 则自动挂载）
    let mut skill_paths = Vec::new();
    let skills_dir = agent_config.root_dir.join("skills");
    if skills_dir.is_dir() {
        if let Ok(canonical) = skills_dir.canonicalize() {
            skill_paths.push(canonical.to_string_lossy().into_owned());
        }
    }

    // 追加系统提示词（保留内核内置规则，仅叠加分类人设 / 会话临时目录约定 / 架构画板指令）
    let mut prompt_sections = Vec::new();
    if kind == "chat" {
        if let Some(cfg) = &category_cfg {
            let sys = cfg.system_prompt.trim();
            if !sys.is_empty() {
                prompt_sections.push(sys.to_string());
            }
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

fn assemble_turn_mcp_servers(
    mcp_registry: &McpRegistry,
    business_mcp_url: &str,
    kind: &str,
    thread_cwd: &Path,
    allowed_tools: Option<&[String]>,
) -> Vec<McpServer> {
    let mut servers = Vec::new();

    // 1. 内置业务工具 MCP 服务（按需 `ToolSurfacePolicy` 注入 enabled_tools / disabled_tools）
    let business_names: BTreeSet<&'static str> = business_tool_catalog()
        .into_iter()
        .map(|s| s.name)
        .collect();

    // 架构画板会话不挂载业务工具面；普通/项目会话未勾选任何业务工具时使用
    // 默认全量业务工具集（与设置页「未选择时使用默认工具集」说明一致）。
    // 注意 proto 的 enabled_tools 为空表示「不限制白名单」，因此全禁用分支
    // 不挂载该 MCP 服务，而不是传入空的 enabled_tools。
    let surface = if kind == "architecture" {
        None
    } else {
        Some(match allowed_tools {
            None => ToolSurfacePolicy::all(),
            Some(list) => {
                let selected: Vec<String> = list
                    .iter()
                    .filter(|name| business_names.contains(name.as_str()))
                    .cloned()
                    .collect();
                if selected.is_empty() {
                    ToolSurfacePolicy::all()
                } else {
                    ToolSurfacePolicy::from_tools(selected)
                }
            }
        })
    };

    let filter =
        surface.map(|policy| ToolDispatcher::with_default_groups(policy).mcp_turn_filter());
    if let Some(filter) = filter.filter(|f| !f.enabled_tools.is_empty()) {
        if !business_mcp_url.is_empty() {
            servers.push(McpServer {
                name: BUILTIN_BUSINESS_MCP_NAME.to_string(),
                transport: Some(mcp_server::Transport::Http(McpHttpTransport {
                    url: business_mcp_url.to_string(),
                    headers: HashMap::new(),
                })),
                startup_timeout_ms: Some(10_000),
                tool_timeout_ms: Some(3_600_000),
                enabled_tools: filter.enabled_tools,
                disabled_tools: filter.disabled_tools,
            });
        }
    }

    // 2. 用户配置的外部 MCP 服务器（Global ∪ Project mcp.json）
    let scope = if kind == "project" {
        McpScope::project(thread_cwd).unwrap_or(McpScope::Global)
    } else {
        McpScope::Global
    };
    if let Ok(merged) = mcp_registry.load_merged_mcp_config(&scope) {
        for (raw_name, cfg) in merged.servers {
            if servers.len() >= 32 {
                break;
            }
            if cfg.enabled == Some(false) {
                continue;
            }
            let Some(clean_name) = sanitize_mcp_server_name(&raw_name) else {
                continue;
            };
            if clean_name == BUILTIN_BUSINESS_MCP_NAME {
                continue;
            }

            // allowed_tools 中的 MCP 名来自 `McpToolStatus.exposedName`（`mcp__<sanitize_tool_name(server)>__<tool>`）。
            let prefix = format!("mcp__{}__", sanitize_tool_name(&raw_name));
            let server_enabled_tools: Vec<String> = match (kind, allowed_tools) {
                ("chat", Some(list)) => {
                    let picked: Vec<String> = list
                        .iter()
                        .filter_map(|t| t.strip_prefix(&prefix).map(str::to_string))
                        .collect();
                    if picked.is_empty() {
                        continue;
                    }
                    picked
                }
                _ => Vec::new(),
            };

            let transport =
                if let Some(url) = cfg.url.as_ref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
                    Some(mcp_server::Transport::Http(McpHttpTransport {
                        url: url.to_string(),
                        headers: cfg.headers.into_iter().collect(),
                    }))
                } else if let Some(cmd) = cfg
                    .command
                    .as_ref()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    Some(mcp_server::Transport::Stdio(McpStdioTransport {
                        command: cmd.to_string(),
                        args: cfg.args,
                        env: cfg.env.into_iter().collect(),
                    }))
                } else {
                    None
                };

            if let Some(transport) = transport {
                servers.push(McpServer {
                    name: clean_name,
                    transport: Some(transport),
                    startup_timeout_ms: Some(
                        cfg.startup_timeout_seconds
                            .unwrap_or(10)
                            .saturating_mul(1000)
                            .max(1000),
                    ),
                    tool_timeout_ms: Some(3_600_000),
                    enabled_tools: server_enabled_tools,
                    disabled_tools: Vec::new(),
                });
            }
        }
    }

    servers
}

/// 满足 `agent.proto` `McpServer.name`：`1..=32` 个 `[A-Za-z0-9_-]`，不以 `_` 首尾、不含连续 `__`。
fn sanitize_mcp_server_name(raw: &str) -> Option<String> {
    let mut out = String::new();
    let mut prev_underscore = false;
    for ch in raw.trim().chars() {
        if out.len() >= 32 {
            break;
        }
        let mapped = if ch.is_ascii_alphanumeric() || ch == '-' {
            prev_underscore = false;
            ch
        } else if ch == '_' {
            if prev_underscore || out.is_empty() {
                continue;
            }
            prev_underscore = true;
            '_'
        } else {
            prev_underscore = false;
            '-'
        };
        out.push(mapped);
    }
    let trimmed = out.trim_matches('_').to_string();
    (!trimmed.is_empty()).then_some(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::db::KernelThreadBinding;
    use crate::mcp::{McpConfig, McpServerConfig};
    use crate::test_util::TempDirGuard;
    use std::collections::BTreeMap;

    fn make_env(
        tag: &str,
    ) -> (
        TempDirGuard,
        DispatcherDb,
        McpRegistry,
        DispatcherAgentConfig,
    ) {
        let dir = TempDirGuard::new(tag);
        let root = dir.path().to_path_buf();
        let db_path = root.join("test.sqlite3");
        let db = DispatcherDb::new(db_path.clone()).unwrap();
        let registry = McpRegistry::new(db.clone());
        let agent_cfg = DispatcherAgentConfig {
            root_dir: root,
            db_path,
            temperature: 0.1,
        };
        (dir, db, registry, agent_cfg)
    }

    fn binding(kind: &str, category_id: &str) -> KernelThreadBinding {
        KernelThreadBinding {
            thread_id: "thread-cfg-1".into(),
            kind: kind.into(),
            category_id: category_id.into(),
            project_id: String::new(),
            custom_title: None,
            cwd: String::new(),
            created_at: "2026-12-22T00:00:00Z".into(),
            updated_at: "2026-12-22T00:00:00Z".into(),
        }
    }

    fn set_tech_tools(db: &DispatcherDb, tools: Vec<String>, dirs: Vec<String>) {
        let mut configs = db.list_chat_category_agent_configs().unwrap();
        let tech_idx = configs
            .iter()
            .position(|c| c.category_id == "tech")
            .unwrap();
        let mut tech = configs.remove(tech_idx);
        tech.allowed_tools = tools;
        tech.project_directories = dirs;
        db.save_chat_category_agent_configs(&[tech]).unwrap();
    }

    #[test]
    fn sanitize_mcp_server_name_respects_proto_constraints() {
        assert_eq!(
            sanitize_mcp_server_name("  My Server.v2  "),
            Some("My-Server-v2".into())
        );
        assert_eq!(sanitize_mcp_server_name("a__b"), Some("a_b".into()));
        assert_eq!(
            sanitize_mcp_server_name("_lead-trail_"),
            Some("lead-trail".into())
        );
        assert_eq!(sanitize_mcp_server_name("___"), None);
        assert_eq!(sanitize_mcp_server_name(""), None);
        let long = "a".repeat(50);
        assert_eq!(sanitize_mcp_server_name(&long).unwrap().len(), 32);
    }

    #[test]
    fn prepare_thread_cwd_validates_project_and_resolves_chat_shared_dir() {
        let (dir, db, _reg, _cfg) = make_env("turn-cwd");
        assert!(prepare_thread_cwd(&db, dir.path(), "project", None, None).is_err());
        assert!(
            prepare_thread_cwd(&db, dir.path(), "project", None, Some("/no/such/dir-xyz")).is_err()
        );

        let proj_dir = dir.path().join("proj");
        std::fs::create_dir(&proj_dir).unwrap();
        let (cwd, cat, kind) =
            prepare_thread_cwd(&db, dir.path(), "project", None, proj_dir.to_str()).unwrap();
        assert_eq!(cwd, proj_dir.canonicalize().unwrap());
        assert_eq!(cat, "");
        assert_eq!(kind, "project");

        let (chat_cwd, chat_cat, chat_kind) =
            prepare_thread_cwd(&db, dir.path(), "chat", Some("tech"), None).unwrap();
        assert_eq!(chat_cat, "tech");
        assert_eq!(chat_kind, "chat");
        assert!(chat_cwd.starts_with(dir.path().canonicalize().unwrap()));

        let shared = dir.path().join("shared-proj");
        std::fs::create_dir(&shared).unwrap();
        set_tech_tools(
            &db,
            vec!["browser_open_url".into()],
            vec![shared.to_string_lossy().into()],
        );
        // 即使旧库中残留 project_directories，聊天会话也不再绑定共享工程目录，统一使用分类单目录。
        let (bound_cwd, _, _) =
            prepare_thread_cwd(&db, dir.path(), "chat", Some("tech"), None).unwrap();
        assert_eq!(bound_cwd, chat_cwd);
    }

    #[test]
    fn retired_only_tool_list_falls_back_to_full_business_surface() {
        let (dir, db, reg, agent_cfg) = make_env("turn-retired-tools");
        set_tech_tools(
            &db,
            vec!["local_zsh".into(), "call_sub_agent".into()],
            Vec::new(),
        );
        let b = binding("chat", "tech");
        let prepared = build_turn_config(
            &db,
            &agent_cfg,
            &reg,
            "http://127.0.0.1:12345/mcp",
            "thread-cfg-1",
            dir.path(),
            Some(&b),
            None,
            None,
        )
        .unwrap();
        let jk = prepared
            .mcp_servers
            .iter()
            .find(|s| s.name == BUILTIN_BUSINESS_MCP_NAME)
            .expect("business MCP server must be attached");
        assert_eq!(jk.enabled_tools.len(), 25);
        assert!(!jk.enabled_tools.contains(&"local_zsh".to_string()));
        assert_eq!(
            prepared.mcp_meta.get("workspace_id").map(String::as_str),
            Some("thread-cfg-1")
        );
        assert!(prepared.mcp_meta.contains_key("session_root"));
    }

    #[test]
    fn explicit_whitelist_and_sanitized_mcp_server_prefix_work_together() {
        let (dir, db, reg, agent_cfg) = make_env("turn-mcp-prefix");
        set_tech_tools(
            &db,
            vec!["browser_open_url".into(), "mcp__my_server__read".into()],
            Vec::new(),
        );
        let mut servers = BTreeMap::new();
        servers.insert(
            "My Server".to_string(),
            McpServerConfig {
                url: Some("https://mcp.example.test/mcp".into()),
                enabled: Some(true),
                ..Default::default()
            },
        );
        db.save_global_mcp_config(&McpConfig { servers }).unwrap();

        let mut settings = db.get_settings_v2().unwrap();
        settings
            .model_library
            .push(crate::agent::db::settings::ModelLibraryEntry {
                id: "lib-kernel-1".into(),
                category: "text".into(),
                url: "https://gw.example.test/v1".into(),
                api_key: "sk-lib".into(),
                model: "kernel-model-x".into(),
                alias: String::new(),
                enabled: true,
                max_tokens: Some(4096),
                context_window: Some(200_000),
            });
        db.save_settings_v2(&settings).unwrap();

        let b = binding("chat", "tech");
        let prepared = build_turn_config(
            &db,
            &agent_cfg,
            &reg,
            "http://127.0.0.1:12345/mcp",
            "thread-cfg-1",
            dir.path(),
            Some(&b),
            Some("lib-kernel-1"),
            Some("附加规则"),
        )
        .unwrap();

        assert_eq!(prepared.model, "kernel-model-x");
        assert_eq!(prepared.context_window_tokens, Some(200_000));
        assert_eq!(prepared.auth.api_key, "sk-lib");
        assert!(prepared
            .additional_instructions
            .as_deref()
            .unwrap_or("")
            .contains("附加规则"));

        let jk = prepared
            .mcp_servers
            .iter()
            .find(|s| s.name == BUILTIN_BUSINESS_MCP_NAME)
            .unwrap();
        assert_eq!(jk.enabled_tools, vec!["browser_open_url".to_string()]);

        let ext = prepared
            .mcp_servers
            .iter()
            .find(|s| s.name == "My-Server")
            .expect("external MCP server matched via sanitized mcp__ prefix");
        assert_eq!(ext.enabled_tools, vec!["read".to_string()]);

        // 架构画板会话不挂业务工具面
        let arch_b = binding("architecture", "__arch_design__");
        let arch_prepared = build_turn_config(
            &db,
            &agent_cfg,
            &reg,
            "http://127.0.0.1:12345/mcp",
            "thread-arch-1",
            dir.path(),
            Some(&arch_b),
            None,
            None,
        )
        .unwrap();
        assert!(arch_prepared
            .mcp_servers
            .iter()
            .all(|s| s.name != BUILTIN_BUSINESS_MCP_NAME));
    }
}
