use std::sync::Arc;

use serde_json::json;

use super::dispatcher::ToolDispatcher;
use super::surface::ToolSurfacePolicy;
use super::{business_tool_catalog, BusinessToolDeps, ToolGroup};
use crate::agent::db::DispatcherDb;
use crate::agent::log_snapshot::LogSnapshotManager;
use crate::mcp_tools_server::BusinessToolsMcpServer;
use crate::ssh_tool::term::TermSessionRegistry;
use crate::ssh_tool::SshSessionManager;
use crate::test_util::TempDirGuard;

fn make_deps(dir: &TempDirGuard) -> Arc<BusinessToolDeps> {
    let db = DispatcherDb::new(dir.path().join("test.sqlite3")).expect("open test db");
    let ssh_manager = SshSessionManager::new(db.pool());
    Arc::new(BusinessToolDeps {
        workspace_id: "ws-test".to_string(),
        session_root: dir.path().to_path_buf(),
        extra_allowed_dirs: Vec::new(),
        db,
        ssh_manager,
        log_snapshots: LogSnapshotManager::new(),
        term_registry: TermSessionRegistry::new(),
        tool_timeouts: Default::default(),
        image_model: None,
        app_handle: None,
    })
}

#[test]
fn catalog_groups_are_complete_and_exclude_kernel_builtin_tools() {
    let catalog: Vec<_> = business_tool_catalog().collect();
    let names: Vec<&str> = catalog.iter().map(|s| s.name).collect();

    assert_eq!(catalog.len(), 25);
    assert_eq!(
        catalog.iter().filter(|s| s.group == ToolGroup::Ssh).count(),
        9
    );
    assert_eq!(
        catalog
            .iter()
            .filter(|s| s.group == ToolGroup::SshTerm)
            .count(),
        6
    );
    assert_eq!(
        catalog
            .iter()
            .filter(|s| s.group == ToolGroup::LogSnapshot)
            .count(),
        6
    );
    assert_eq!(
        catalog
            .iter()
            .filter(|s| s.group == ToolGroup::Media)
            .count(),
        3
    );
    assert_eq!(
        catalog
            .iter()
            .filter(|s| s.group == ToolGroup::Browser)
            .count(),
        1
    );

    // 内核已具备的本地执行/文件工具不得再暴露。
    for removed in [
        "local_zsh",
        "read_file",
        "list_dir",
        "glob",
        "grep",
        "apply_patch",
        "run_tool_program",
        "run_python",
    ] {
        assert!(
            !names.contains(&removed),
            "kernel-native tool `{removed}` should not be exposed via business MCP"
        );
    }
}

fn group_policy(group: ToolGroup) -> ToolSurfacePolicy {
    ToolSurfacePolicy {
        enabled_groups: [group].into_iter().collect(),
        ..ToolSurfacePolicy::default()
    }
}

#[test]
fn surface_policy_filters_groups_and_builds_submit_turn_mcp_filter() {
    let policy = ToolSurfacePolicy {
        enabled_groups: [ToolGroup::Ssh, ToolGroup::SshTerm].into_iter().collect(),
        explicit_tools: ["browser_open_url".to_string()].into_iter().collect(),
        disabled_tools: ["ssh_exec".to_string()].into_iter().collect(),
    };

    let dispatcher = ToolDispatcher::with_default_groups(policy.clone());
    let visible: Vec<&str> = dispatcher.visible_specs().map(|s| s.name).collect();
    let filter = policy.to_mcp_filter();

    assert_eq!(visible.len(), 15);
    assert!(!visible.contains(&"ssh_exec"));
    assert!(visible.contains(&"ssh_list_servers"));
    assert!(visible.contains(&"ssh_term_open"));
    assert!(visible.contains(&"browser_open_url"));
    assert!(!visible.contains(&"generate_image"));

    assert_eq!(filter.enabled_tools.len(), visible.len());
    assert_eq!(filter.enabled_tools.len() + filter.disabled_tools.len(), 25);
    assert!(filter.disabled_tools.contains(&"ssh_exec".to_string()));
    assert!(filter
        .enabled_tools
        .contains(&"browser_open_url".to_string()));
}

#[test]
fn surface_policy_explicit_tools_uses_least_privilege() {
    let policy = ToolSurfacePolicy::from_tools(["ssh_list_servers", "ssh_term_list"]);
    let dispatcher = ToolDispatcher::with_default_groups(policy);
    let visible: Vec<&str> = dispatcher.visible_specs().map(|s| s.name).collect();
    assert_eq!(visible, vec!["ssh_list_servers", "ssh_term_list"]);
}

#[tokio::test]
async fn dispatcher_rejects_invalid_arguments_before_the_handler_runs() {
    let dir = TempDirGuard::new("tool-dispatch");
    let deps = make_deps(&dir);
    let dispatcher = ToolDispatcher::shared();
    for (name, args, code) in [
        ("unregistered", json!({}), "unknown_tool"),
        ("ssh_exec", json!({}), "invalid_args"),
        ("browser_open_url", json!({"url":32}), "invalid_args"),
        (
            "edit_image",
            json!({"image_path":"../../outside.jpg","prompt":"test"}),
            "path_sandbox_denied",
        ),
        (
            "edit_image",
            json!({"image_path":"chat-image://12345678","prompt":"test"}),
            "path_sandbox_denied",
        ),
        (
            "sync_directory",
            json!({"ssh_profile":"a","source":"file:///etc/passwd","destination":"/tmp/sub"}),
            "path_sandbox_denied",
        ),
    ] {
        let error = dispatcher
            .dispatch(deps.clone(), name, args)
            .await
            .unwrap_err();
        assert_eq!(error.code.as_deref(), Some(code), "{name}: {error}");
    }
}

#[tokio::test]
async fn allowlist_and_path_sandbox_enforce_boundaries() {
    let dir = TempDirGuard::new("tools-core-sandbox");
    let deps = make_deps(&dir);
    let dispatcher = ToolDispatcher::with_default_groups(group_policy(ToolGroup::Browser));

    let disabled_err = dispatcher
        .dispatch(deps.clone(), "ssh_list_servers", json!({}))
        .await
        .expect_err("ssh tool should be blocked by allowlist");
    assert_eq!(disabled_err.code.as_deref(), Some("tool_disabled"));

    let traversal_err = dispatcher
        .dispatch(
            deps,
            "browser_open_url",
            json!({ "url": "../../etc/passwd" }),
        )
        .await
        .expect_err("path traversal should be blocked by path sandbox");
    assert_eq!(traversal_err.code.as_deref(), Some("path_sandbox_denied"));
}

#[test]
fn mcp_server_for_surface_exposes_only_selected_tools() {
    let dir = TempDirGuard::new("tools-core-mcp-surface");
    let deps = make_deps(&dir);
    let server = BusinessToolsMcpServer::with_dispatcher(
        deps,
        dir.path().to_path_buf(),
        Arc::new(ToolDispatcher::with_default_groups(group_policy(
            ToolGroup::SshTerm,
        ))),
    );
    let tools = server.tools_list();
    assert_eq!(tools.len(), 6);
    assert!(tools.iter().all(|t| t.name.starts_with("ssh_term_")));
}

#[tokio::test]
async fn mcp_http_host_is_stateless_and_returns_no_session_id() {
    use crate::mcp_tools_server::BusinessMcpHttpHost;
    use rmcp::model::{ClientConfig, ProtocolVersion};
    use rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig;
    use rmcp::transport::StreamableHttpClientTransport;
    use rmcp::{ClientHandler, ServiceExt};

    #[derive(Clone, Default)]
    struct TestClient;

    impl ClientHandler for TestClient {
        fn get_info(&self) -> ClientConfig {
            ClientConfig::default().with_protocol_version(ProtocolVersion::LATEST_WITH_INITIALIZE)
        }
    }

    let dir = TempDirGuard::new("tools-core-mcp-http-stateless");
    let deps = make_deps(&dir);
    let server = BusinessToolsMcpServer::with_dispatcher(
        deps,
        dir.path().to_path_buf(),
        Arc::new(ToolDispatcher::with_default_groups(group_policy(
            ToolGroup::SshTerm,
        ))),
    );
    let host = BusinessMcpHttpHost::start(server)
        .await
        .expect("start mcp http host");

    // 1. 原始 POST initialize 应无状态返回 JSON 且不颁发 Mcp-Session-Id
    let client = reqwest::Client::new();
    let init_resp = client
        .post(host.url())
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream")
        .header(
            "mcp-protocol-version",
            ProtocolVersion::LATEST_WITH_INITIALIZE.to_string(),
        )
        .json(&json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": { "name": "test-client", "version": "0.1.0" }
            }
        }))
        .send()
        .await
        .expect("send initialize");
    assert_eq!(init_resp.status(), reqwest::StatusCode::OK);
    assert!(
        init_resp.headers().get("mcp-session-id").is_none(),
        "stateless MCP host must not issue mcp-session-id"
    );
    let content_type = init_resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(
        content_type.contains("application/json"),
        "expected application/json response, got {content_type}"
    );

    // 2. 独立 SSE GET 应返回 405 Method Not Allowed（不再建立会超时的会话流）
    let get_resp = client
        .get(host.url())
        .header("accept", "text/event-stream")
        .header(
            "mcp-protocol-version",
            ProtocolVersion::LATEST_WITH_INITIALIZE.to_string(),
        )
        .send()
        .await
        .expect("send get");
    assert_eq!(get_resp.status(), reqwest::StatusCode::METHOD_NOT_ALLOWED);

    // 3. 与内核同配置的 rmcp 客户端（reinit_on_expired_session = false）可正常握手并列出工具
    let mut options = StreamableHttpClientTransportConfig::with_uri(host.url().to_string());
    options.reinit_on_expired_session = false;
    options = options.custom_headers(std::collections::HashMap::from([(
        http::header::AUTHORIZATION,
        host.token().parse().unwrap(),
    )]));
    let service = TestClient
        .serve(StreamableHttpClientTransport::from_config(options))
        .await
        .expect("rmcp client handshake");
    let tools = service
        .peer()
        .list_tools(None)
        .await
        .expect("rmcp list_tools");
    assert_eq!(tools.tools.len(), 6);
    let _ = service.cancel().await;
}

#[tokio::test]
async fn handlers_validate_terminal_ownership_and_sync_destination() {
    let dir = TempDirGuard::new("tools-core-arguments");
    let deps = make_deps(&dir);
    let dispatcher = ToolDispatcher::with_default_groups(ToolSurfacePolicy::all());
    let err = dispatcher
        .dispatch(
            deps.clone(),
            "ssh_term_send",
            json!({ "term_id": "term_missing", "text": "ls\r" }),
        )
        .await
        .unwrap_err();
    assert_eq!(err.code.as_deref(), Some("term_not_found"));
    let err = dispatcher
        .dispatch(
            deps.clone(),
            "sync_directory",
            json!({ "ssh_profile": "srv-1", "source": ".", "destination": "/" }),
        )
        .await
        .unwrap_err();
    assert!(err.message.contains("非根目录"), "{err}");
}
