//! registry 纯函数单测：配置合并、新鲜度、解析、状态聚合与工具名规范化。

use std::path::{Path, PathBuf};
use std::time::Duration;

use rmcp::model::Tool;

use super::check::aggregate_server_statuses;
use super::config::{is_fresh, merge_configs};
use super::resolve::{
    normalize_transport_name, resolve_cwd, resolve_mcp_tool, resolve_server_config,
    resolve_transport_kind, sanitize_tool_name,
};
use crate::mcp::{McpAggregateStatus, McpConfig, McpServerConfig, McpServerState, McpServerStatus};

fn server(command: &str) -> McpServerConfig {
    McpServerConfig {
        command: Some(command.to_string()),
        ..Default::default()
    }
}

#[test]
fn merge_configs_prefers_project_entries_on_name_collision() {
    let mut global = McpConfig::default();
    global
        .servers
        .insert("shared".to_string(), server("global-bin"));
    global
        .servers
        .insert("global-only".to_string(), server("g"));
    let mut project = McpConfig::default();
    project
        .servers
        .insert("shared".to_string(), server("project-bin"));
    project
        .servers
        .insert("project-only".to_string(), server("p"));

    let merged = merge_configs(global, project);
    assert_eq!(merged.servers.len(), 3);
    assert_eq!(
        merged.servers["shared"].command.as_deref(),
        Some("project-bin")
    );
    assert!(merged.servers.contains_key("global-only"));
    assert!(merged.servers.contains_key("project-only"));
}

#[test]
fn merge_configs_handles_empty_sides() {
    let empty = McpConfig::default();
    let mut one = McpConfig::default();
    one.servers.insert("a".to_string(), server("a"));

    assert!(merge_configs(empty.clone(), McpConfig::default())
        .servers
        .is_empty());
    assert_eq!(merge_configs(empty.clone(), one.clone()).servers.len(), 1);
    assert_eq!(merge_configs(one, empty).servers.len(), 1);
}

#[test]
fn is_fresh_boundary_is_inclusive_at_max_age() {
    let max_age = Duration::from_secs(300);
    let now = 1_000_000_000_000;
    assert!(is_fresh(now - 300_000, now, max_age));
    assert!(!is_fresh(now - 300_001, now, max_age));
    assert!(is_fresh(now, now, max_age));
}

#[test]
fn resolve_cwd_requires_absolute_paths_in_global_scope() {
    let base = PathBuf::from("/tmp/project");
    assert_eq!(
        resolve_cwd(Some(&base), "s", "sub/dir").unwrap(),
        base.join("sub/dir")
    );
    assert_eq!(
        resolve_cwd(Some(&base), "s", "/abs/path").unwrap(),
        PathBuf::from("/abs/path")
    );
    assert_eq!(
        resolve_cwd(None, "s", "/abs/path").unwrap(),
        PathBuf::from("/abs/path")
    );
    let error = resolve_cwd(None, "fetch", "relative").unwrap_err();
    assert!(error.contains("fetch"));
    assert!(error.contains("绝对路径"));
}

#[test]
fn resolve_server_config_rejects_invalid_shapes() {
    let base = Path::new("/tmp/project");
    assert!(resolve_server_config(None, "empty", server("  ")).is_err());
    let missing_command = McpServerConfig::default();
    assert!(resolve_server_config(Some(base), "a", missing_command).is_err());

    let zero_timeout = McpServerConfig {
        command: Some("node".to_string()),
        startup_timeout_seconds: Some(0),
        ..Default::default()
    };
    let error = resolve_server_config(Some(base), "a", zero_timeout).unwrap_err();
    assert!(error.contains("startupTimeoutSeconds"));

    let unknown_transport = McpServerConfig {
        transport: Some("carrier-pigeon".to_string()),
        command: Some("node".to_string()),
        ..Default::default()
    };
    assert!(resolve_server_config(Some(base), "a", unknown_transport).is_err());
}

#[test]
fn http_transport_rejects_invalid_url_and_duplicate_headers_without_exposing_values() {
    let mut config = McpServerConfig {
        url: Some("file:///private/secret".into()),
        ..Default::default()
    };
    let error = resolve_server_config(None, "docs", config.clone()).unwrap_err();
    assert!(error.contains("HTTP") && !error.contains("secret"));
    config.url = Some("https://example.test/mcp".into());
    config
        .headers
        .insert("Authorization".into(), "secret".into());
    config
        .headers
        .insert("authorization".into(), "another".into());
    let error = resolve_server_config(None, "docs", config).unwrap_err();
    assert!(error.contains("重复") && !error.contains("secret"));
}

#[test]
fn transport_kind_inference_and_aliases() {
    assert_eq!(resolve_transport_kind(&server("node")).unwrap(), "stdio");
    assert_eq!(
        resolve_transport_kind(&McpServerConfig {
            url: Some("http://x".to_string()),
            ..Default::default()
        })
        .unwrap(),
        "streamable_http"
    );
    assert_eq!(
        normalize_transport_name("Streamable-HTTP"),
        "streamable_http"
    );
    assert_eq!(normalize_transport_name("http"), "streamable_http");
    assert_eq!(normalize_transport_name("stdio"), "stdio");
}

#[test]
fn aggregate_statuses_count_enabled_and_healthy() {
    let healthy = McpServerStatus {
        name: "a".to_string(),
        transport: "stdio".to_string(),
        enabled: true,
        state: McpServerState::Healthy,
        summary: String::new(),
        error: None,
        tool_count: 0,
        tools: vec![],
    };
    let disabled = McpServerStatus {
        enabled: false,
        name: "b".to_string(),
        ..healthy.clone()
    };
    let failed = McpServerStatus {
        name: "c".to_string(),
        state: McpServerState::ConnectionFailed,
        ..healthy.clone()
    };

    let aggregate = aggregate_server_statuses(&[]);
    assert!(matches!(aggregate, McpAggregateStatus::NotConfigured));
    // 仅启用且全部健康的列表 → Healthy（禁用条目不参与健康判定）。
    let aggregate = aggregate_server_statuses(&[healthy.clone(), disabled]);
    assert!(matches!(aggregate, McpAggregateStatus::Healthy));
    // 启用但存在失败 → Degraded。
    let aggregate = aggregate_server_statuses(&[healthy, failed]);
    assert!(matches!(aggregate, McpAggregateStatus::Degraded));
}

#[test]
fn only_server_prefix_is_normalized() {
    assert_eq!(sanitize_tool_name("My-Server.1"), "my_server_1");
    assert_eq!(sanitize_tool_name("___"), "tool");

    let tool = |name: &str| {
        serde_json::from_value::<Tool>(serde_json::json!({
            "name": name,
            "inputSchema": { "type": "object" }
        }))
        .unwrap()
    };
    let first = resolve_mcp_tool("srv", tool("read"));
    let second = resolve_mcp_tool("Srv", tool("Read-File.v2"));
    assert_eq!(first.canonical_name, "mcp__srv__read");
    assert_eq!(second.canonical_name, "mcp__srv__Read-File.v2");
}

#[test]
fn project_switches_are_private_follow_global_updates_and_expire_on_removal() {
    use crate::agent::db::DispatcherDb;
    use crate::mcp::{McpRegistry, McpScope};
    use crate::project::storage::Project;
    use crate::test_util::TempDirGuard;
    use std::fs;

    let tmp = TempDirGuard::new("project-switches");
    let db = DispatcherDb::new(tmp.path().join("db.sqlite")).unwrap();
    let [one, two] = ["one", "two"].map(|id| {
        let path = tmp.path().canonicalize().unwrap().join(id);
        fs::create_dir(&path).unwrap();
        db.register_project(&Project {
            id: id.into(),
            name: id.into(),
            path: path.display().to_string(),
            last_opened_at: 1,
        })
        .unwrap();
        path
    });
    let mut global = McpConfig::default();
    let mut docs = server("local-docs");
    docs.env.insert("TOKEN".into(), "sample-secret".into());
    global.servers.insert("docs.v2".into(), docs);
    global.servers.insert(
        "tools".into(),
        McpServerConfig {
            url: Some("https://example.test".into()),
            headers: [("auth".to_string(), "sample-header".to_string())].into(),
            ..Default::default()
        },
    );
    db.save_global_mcp_config(&global).unwrap();
    let registry = McpRegistry::new(db.clone());
    let load = |path: &Path| {
        registry
            .load_merged_mcp_config(&McpScope::project(path).unwrap())
            .unwrap()
            .servers
    };

    assert!(registry
        .set_project_enabled(&one, "missing", false)
        .is_err());
    registry
        .set_project_enabled(&one, "docs.v2", false)
        .unwrap();
    registry.set_project_enabled(&one, "tools", false).unwrap();
    assert!(!one.join(".jkcodingagent").exists());
    let raw = db.get_app_config_json("mcp.enabled.one").unwrap().unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&raw).unwrap(),
        serde_json::json!({"docs.v2":false, "tools":false})
    );
    assert_eq!(load(&one)["tools"].enabled, Some(false));
    assert_eq!(load(&two)["tools"].enabled, Some(true));
    global
        .servers
        .get_mut("tools")
        .unwrap()
        .headers
        .insert("auth".into(), "changed".into());
    db.save_global_mcp_config(&global).unwrap();
    assert_eq!(load(&one)["tools"].headers["auth"], "changed");

    let conf = one.join(".jkcodingagent");
    fs::create_dir(&conf).unwrap();
    let file = conf.join("mcp.json");
    let source = r#"{"mcpServers":{"tools":{"command":"project-tool","extra":42}}}"#;
    fs::write(&file, source).unwrap();
    registry.set_project_enabled(&one, "tools", true).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), source);
    let current = load(&one);
    assert_eq!(current["tools"].command.as_deref(), Some("project-tool"));
    assert!(current["tools"].headers.is_empty());
    assert_eq!(current["docs.v2"].enabled, Some(false));

    fs::write(&file, "{").unwrap();
    assert!(registry.set_project_enabled(&one, "tools", false).is_err());
    assert_eq!(fs::read_to_string(&file).unwrap(), "{");
    db.delete_project("one", &[]).unwrap();
    assert!(db.get_app_config_json("mcp.enabled.one").unwrap().is_none());
    assert!(db.set_project_mcp_flag(&one, "tools", true).is_err());
}

#[cfg(unix)]
#[test]
fn redirected_project_configuration_is_rejected() {
    use crate::agent::db::DispatcherDb;
    use crate::mcp::{McpRegistry, McpScope};
    use crate::test_util::TempDirGuard;
    let tmp = TempDirGuard::new("project-redirect");
    let external = TempDirGuard::new("other-config");
    let db = DispatcherDb::new(tmp.path().join("db.sqlite")).unwrap();
    std::os::unix::fs::symlink(external.path(), tmp.path().join(".jkcodingagent")).unwrap();
    let scope = McpScope::project(tmp.path()).unwrap();
    assert!(McpRegistry::new(db).load_merged_mcp_config(&scope).is_err());
    assert!(crate::project::commit_prompt(tmp.path()).is_err());
}
