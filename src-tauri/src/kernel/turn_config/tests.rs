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
    let mut settings = db.get_settings_v2().unwrap();
    settings
        .chat
        .chat_model_configs
        .push(DispatcherModelConfig {
            model: "chat-default".into(),
            active: true,
            ..Default::default()
        });
    db.save_settings_v2(&settings).unwrap();
    let registry = McpRegistry::new(db.clone());
    let agent_cfg = DispatcherAgentConfig {
        root_dir: root,
        db_path,
    };
    (dir, db, registry, agent_cfg)
}

fn binding(kind: &str, category_id: &str, cwd: &Path) -> KernelThreadBinding {
    KernelThreadBinding {
        thread_id: "thread-cfg-1".into(),
        kind: kind.into(),
        category_id: category_id.into(),
        project_id: String::new(),
        custom_title: None,
        cwd: cwd.to_string_lossy().into_owned(),
        created_at: "2026-12-22T00:00:00Z".into(),
        updated_at: "2026-12-22T00:00:00Z".into(),
    }
}

fn set_tech_tools(db: &DispatcherDb, tools: Vec<String>) {
    let mut configs = db.list_chat_category_agent_configs().unwrap();
    let tech_idx = configs
        .iter()
        .position(|c| c.category_id == "tech")
        .unwrap();
    let mut tech = configs.remove(tech_idx);
    tech.allowed_tools = tools;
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
fn prepare_thread_cwd_validates_project_and_uses_category_cwd() {
    let (dir, db, _reg, _cfg) = make_env("turn-cwd");
    assert!(prepare_thread_cwd(&db, dir.path(), "project", None, None).is_err());
    assert!(
        prepare_thread_cwd(&db, dir.path(), "project", None, Some("/no/such/dir-xyz")).is_err()
    );

    let proj_dir = dir.path().join("proj");
    std::fs::create_dir(&proj_dir).unwrap();
    assert!(prepare_thread_cwd(&db, dir.path(), "project", None, proj_dir.to_str()).is_err());
    db.register_project(&crate::project::storage::Project {
        id: "p".into(),
        name: "proj".into(),
        path: proj_dir.display().to_string(),
        last_opened_at: 0,
    })
    .unwrap();
    assert!(prepare_thread_cwd(&db, dir.path(), "chat", None, Some("p")).is_err());
    assert!(prepare_thread_cwd(&db, dir.path(), "architecture", None, Some("p")).is_err());
    let (cwd, cat, kind) = prepare_thread_cwd(&db, dir.path(), "project", None, Some("p")).unwrap();
    assert_eq!(cwd, proj_dir.canonicalize().unwrap());
    assert_eq!(cat, "");
    assert_eq!(kind, "project");

    let (chat_cwd, chat_cat, chat_kind) =
        prepare_thread_cwd(&db, dir.path(), "chat", Some("tech"), None).unwrap();
    assert_eq!(chat_cat, "tech");
    assert_eq!(chat_kind, "chat");
    assert!(chat_cwd.starts_with(dir.path().canonicalize().unwrap()));

    set_tech_tools(&db, vec!["browser_open_url".into()]);
    let (bound_cwd, _, _) =
        prepare_thread_cwd(&db, dir.path(), "chat", Some("tech"), None).unwrap();
    assert_eq!(bound_cwd, chat_cwd);
}

#[test]
fn retired_only_tool_list_falls_back_to_full_business_surface() {
    let (dir, db, reg, agent_cfg) = make_env("turn-retired-tools");
    set_tech_tools(&db, vec!["local_zsh".into(), "call_sub_agent".into()]);
    let b = binding("chat", "tech", dir.path());
    let prepared = build_turn_config(
        &db,
        &agent_cfg,
        &reg,
        ("http://127.0.0.1:12345/mcp", "test-token"),
        &b,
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
            provider_id: "provider-kernel".into(),
            category: "text".into(),
            url: String::new(),
            api_key: String::new(),
            model: "kernel-model-x".into(),
            alias: String::new(),
            enabled: true,
            max_tokens: Some(4096),
            context_window: Some(200_000),
        });
    settings
        .model_providers
        .push(crate::agent::db::settings::ModelProvider {
            id: "provider-kernel".into(),
            name: "网关".into(),
            url: "https://gw.example.test/v1".into(),
            api_key: "sk-lib".into(),
            enabled: true,
        });
    db.save_settings_v2(&settings).unwrap();

    let b = binding("chat", "tech", dir.path());
    let prepared = build_turn_config(
        &db,
        &agent_cfg,
        &reg,
        ("http://127.0.0.1:12345/mcp", "test-token"),
        &b,
        Some("lib-kernel-1"),
    )
    .unwrap();

    assert_eq!(prepared.model, "kernel-model-x");
    assert_eq!(prepared.context_window_tokens, Some(200_000));
    assert_eq!(prepared.auth.api_key, "sk-lib");
    assert!(prepared
        .additional_instructions
        .as_deref()
        .unwrap_or("")
        .contains("会话专属临时与上传目录："));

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
    let arch_b = binding("architecture", "__arch_design__", dir.path());
    let arch_prepared = build_turn_config(
        &db,
        &agent_cfg,
        &reg,
        ("http://127.0.0.1:12345/mcp", "test-token"),
        &arch_b,
        None,
    )
    .unwrap();
    assert_eq!(arch_prepared.model, "chat-default");
    assert!(arch_prepared.additional_instructions.is_none());
    assert!(arch_prepared
        .mcp_servers
        .iter()
        .all(|s| s.name != BUILTIN_BUSINESS_MCP_NAME));
}

const LOCAL_MCP: (&str, &str) = ("http://127.0.0.1:12345/mcp", "test-token");

#[test]
fn explicit_off_is_distinct_from_default_and_preserves_external_tools() {
    let (dir, db, reg, _) = make_env("tools-off");
    let cfg = McpServerConfig {
        url: Some("https://example.test/mcp".into()),
        ..Default::default()
    };
    db.save_global_mcp_config(&McpConfig {
        servers: BTreeMap::from([("Docs".into(), cfg)]),
    })
    .unwrap();
    let selection = vec!["@business:none".into(), "mcp__docs__List-Files.v2".into()];
    let servers =
        assemble_turn_mcp_servers(&reg, LOCAL_MCP, "chat", dir.path(), Some(&selection)).unwrap();
    assert_eq!(servers.len(), 1);
    assert_eq!(servers[0].enabled_tools, ["List-Files.v2"]);
    assert_eq!(servers[0].tool_timeout_ms, Some(3_600_000));
    assert!(
        matches!(&servers[0].transport, Some(crate::kernel::proto::v1::mcp_server::Transport::Http(t)) if t.headers.is_empty())
    );
    let servers =
        assemble_turn_mcp_servers(&reg, LOCAL_MCP, "chat", dir.path(), Some(&[])).unwrap();
    assert_eq!(servers.len(), 1);
    assert_eq!(servers[0].enabled_tools.len(), 25);
    assert_eq!(
        servers[0].tool_timeout_ms,
        Some(crate::agent::tools_core::budget::BUILTIN_BUSINESS_MCP_TOOL_TIMEOUT_MS)
    );
    assert!(servers[0].tool_timeout_ms < Some(3_600_000));
    assert!(
        matches!(&servers[0].transport, Some(crate::kernel::proto::v1::mcp_server::Transport::Http(t)) if t.headers["authorization"] == LOCAL_MCP.1)
    );
    set_tech_tools(&db, vec!["ssh_memo_read".into()]);
    assert_eq!(db.chat_turn_config("tech").unwrap().0, ["ssh_memo_get"]);
}

#[test]
fn reject_ambiguous_mcp_names_instead_of_sharing_permissions() {
    let (dir, db, reg, _) = make_env("tools-collision");
    let cfg = McpServerConfig {
        url: Some("https://example.test/mcp".into()),
        ..Default::default()
    };
    db.save_global_mcp_config(&McpConfig {
        servers: BTreeMap::from([("docs-v2".into(), cfg.clone()), ("docs.v2".into(), cfg)]),
    })
    .unwrap();
    assert!(assemble_turn_mcp_servers(
        &reg,
        LOCAL_MCP,
        "chat",
        dir.path(),
        Some(&["mcp__docs_v2__read".into()])
    )
    .is_err());
    assert!(assemble_turn_mcp_servers(&reg, LOCAL_MCP, "global", dir.path(), None).is_err());
    assert!(assemble_turn_mcp_servers(&reg, LOCAL_MCP, "chat", dir.path(), Some(&[])).is_ok());
}

#[test]
fn unknown_category_and_explicit_missing_model_fail_before_submission() {
    let (dir, db, _, _) = make_env("invalid-chat");
    for category in ["../outside", "missing", "/absolute"] {
        assert!(prepare_thread_cwd(&db, dir.path(), "chat", Some(category), None).is_err());
    }
    assert!(
        resolve_turn_model_spec(&db.get_settings_v2().unwrap(), "chat", Some("removed")).is_err()
    );
}

#[test]
fn model_selection_validates_the_slot_and_explicit_overrides() {
    let mut settings = AhaSettingsV2::default();
    assert!(resolve_turn_model_spec(&settings, "chat", None).is_err());
    let vision: crate::agent::db::settings::ModelLibraryEntry = serde_json::from_value(
        serde_json::json!({"id":"vision","providerId":"vp","category":"vision","model":"vision-1"}),
    )
    .unwrap();
    let provider = crate::agent::db::settings::ModelProvider {
        id: "vp".into(),
        name: "视觉服务".into(),
        url: "https://vision.example/v1".into(),
        api_key: "sk-vision".into(),
        enabled: true,
    };
    settings
        .shared
        .vision_model_configs
        .push(DispatcherModelConfig::from_provider_entry(
            &provider, &vision,
        ));
    settings.model_providers.push(provider);
    settings.model_library.push(vision);
    assert_eq!(
        resolve_turn_model_spec(&settings, "architecture", None)
            .unwrap()
            .model,
        "vision-1"
    );
    assert!(resolve_turn_model_spec(&settings, "project", Some("vision")).is_err());
    assert!(resolve_turn_model_spec(&settings, "unknown", Some("vision")).is_err());
    settings.model_library[0].enabled = false;
    assert!(resolve_turn_model_spec(&settings, "architecture", None).is_err());
    settings.model_library[0].enabled = true;
    settings.model_providers[0].enabled = false;
    assert!(resolve_turn_model_spec(&settings, "architecture", None).is_err());
}

#[test]
fn explicit_model_override_picks_sibling_model_under_same_provider() {
    let mut settings = AhaSettingsV2::default();
    let provider = crate::agent::db::settings::ModelProvider {
        id: "p".into(),
        name: "同一网关".into(),
        url: "https://gateway.example/v1".into(),
        api_key: "sk-shared".into(),
        enabled: true,
    };
    for (id, model) in [("m1", "model-small"), ("m2", "model-large")] {
        let entry: crate::agent::db::settings::ModelLibraryEntry = serde_json::from_value(
            serde_json::json!({"id": id, "providerId": "p", "category": "text", "model": model}),
        )
        .unwrap();
        if id == "m1" {
            settings
                .chat
                .chat_model_configs
                .push(DispatcherModelConfig::from_provider_entry(
                    &provider, &entry,
                ));
        }
        settings.model_library.push(entry);
    }
    settings.model_providers.push(provider);

    let spec = resolve_turn_model_spec(&settings, "chat", Some("m2")).unwrap();
    assert_eq!(spec.model, "model-large");
    assert_eq!(spec.url, "https://gateway.example/v1");
    assert_eq!(spec.api_key, "sk-shared");
    let default_spec = resolve_turn_model_spec(&settings, "chat", None).unwrap();
    assert_eq!(default_spec.model, "model-small");
}
