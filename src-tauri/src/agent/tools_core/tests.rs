use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

use async_trait::async_trait;
use serde_json::{json, Value};

use super::dispatcher::ToolDispatcher;
use super::hooks::{
    HookDecision, PathSandboxHook, SshSecurityReviewHook, ToolCallContext, ToolHook,
};
use super::surface::ToolSurfacePolicy;
use super::{business_tool_catalog, BusinessToolDeps, BusinessToolSpec, ToolGroup, ToolOutput};
use crate::agent::db::DispatcherDb;
use crate::agent::log_snapshot::LogSnapshotManager;
use crate::agent::review_gate::ToolReviewContext;
use crate::agent::tool_error::ToolError;
use crate::agent::tool_policy::ToolTimeoutDefaults;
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
        review_context: ToolReviewContext::disabled(),
        tool_timeouts: ToolTimeoutDefaults::default(),
        app_handle: None,
    })
}

#[test]
fn catalog_groups_are_complete_and_exclude_kernel_builtin_tools() {
    let catalog = business_tool_catalog();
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

#[test]
fn surface_policy_filters_groups_and_builds_submit_turn_mcp_filter() {
    let policy = ToolSurfacePolicy::from_groups([ToolGroup::Ssh, ToolGroup::SshTerm])
        .disable("ssh_exec")
        .allow("browser_open_url");

    let dispatcher = ToolDispatcher::with_default_groups(policy);
    let visible: Vec<&str> = dispatcher.visible_specs().iter().map(|s| s.name).collect();
    let filter = dispatcher.mcp_turn_filter();

    // 9 ssh - 1 disabled(ssh_exec) + 6 ssh_term + 1 explicit(browser_open_url) = 15
    assert_eq!(visible.len(), 15);
    assert!(!visible.contains(&"ssh_exec"));
    assert!(visible.contains(&"ssh_list_servers"));
    assert!(visible.contains(&"ssh_term_open"));
    assert!(visible.contains(&"browser_open_url"));
    assert!(!visible.contains(&"generate_image"));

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
    let visible: Vec<&str> = dispatcher.visible_specs().iter().map(|s| s.name).collect();
    assert_eq!(visible, vec!["ssh_list_servers", "ssh_term_list"]);
}

struct RecordingHook {
    mutate_to: Option<Value>,
    deny: bool,
    on_error_calls: AtomicUsize,
    after_calls: AtomicUsize,
}

#[async_trait]
impl ToolHook for RecordingHook {
    fn name(&self) -> &'static str {
        "recording"
    }

    async fn before_call(&self, _ctx: &mut ToolCallContext) -> HookDecision {
        if self.deny {
            return HookDecision::Deny(ToolError::new("错误：被 hook 拦截").with_code("hook_deny"));
        }
        if let Some(val) = self.mutate_to.clone() {
            return HookDecision::MutateArgs(val);
        }
        HookDecision::Continue
    }

    async fn after_call(
        &self,
        _ctx: &ToolCallContext,
        _result: &mut Result<ToolOutput, ToolError>,
    ) {
        self.after_calls.fetch_add(1, Ordering::SeqCst);
    }

    async fn on_error(&self, _ctx: &ToolCallContext, _error: &ToolError) {
        self.on_error_calls.fetch_add(1, Ordering::SeqCst);
    }
}

#[tokio::test]
async fn dispatcher_runs_hooks_for_mutate_and_deny() {
    let dir = TempDirGuard::new("tools-core-hooks");
    let deps = make_deps(&dir);
    let handler_ran = Arc::new(AtomicBool::new(false));
    let mut dispatcher = ToolDispatcher::new(ToolSurfacePolicy::all());
    let hook = Arc::new(RecordingHook {
        mutate_to: Some(json!({ "value": "mutated" })),
        deny: false,
        on_error_calls: AtomicUsize::new(0),
        after_calls: AtomicUsize::new(0),
    });
    dispatcher.register_hook(hook.clone());
    let ran_flag = handler_ran.clone();
    dispatcher.register_tool(
        BusinessToolSpec {
            name: "echo",
            group: ToolGroup::Browser,
            description: "echo test",
            input_schema: json!({ "type": "object" }),
        },
        move |ctx| {
            ran_flag.store(true, Ordering::SeqCst);
            Box::pin(async move { Ok(ToolOutput::text(ctx.args["value"].as_str().unwrap_or(""))) })
        },
    );

    let out = dispatcher
        .dispatch(deps.clone(), "echo", json!({ "value": "raw" }))
        .await
        .expect("mutated call should succeed");
    assert_eq!(out.text, "mutated");
    assert!(handler_ran.load(Ordering::SeqCst));
    assert_eq!(hook.after_calls.load(Ordering::SeqCst), 1);
    assert_eq!(hook.on_error_calls.load(Ordering::SeqCst), 0);

    // Deny 短路 handler 并触发 on_error + after_call。
    let ran2 = Arc::new(AtomicBool::new(false));
    let mut deny_dispatcher = ToolDispatcher::new(ToolSurfacePolicy::all());
    let deny_hook = Arc::new(RecordingHook {
        mutate_to: None,
        deny: true,
        on_error_calls: AtomicUsize::new(0),
        after_calls: AtomicUsize::new(0),
    });
    deny_dispatcher.register_hook(deny_hook.clone());
    let ran2_flag = ran2.clone();
    deny_dispatcher.register_tool(
        BusinessToolSpec {
            name: "echo",
            group: ToolGroup::Browser,
            description: "echo test",
            input_schema: json!({ "type": "object" }),
        },
        move |_| {
            ran2_flag.store(true, Ordering::SeqCst);
            Box::pin(async { Ok(ToolOutput::text("should not run")) })
        },
    );

    let err = deny_dispatcher
        .dispatch(deps, "echo", json!({}))
        .await
        .expect_err("denied call should return error");
    assert_eq!(err.code.as_deref(), Some("hook_deny"));
    assert!(!ran2.load(Ordering::SeqCst));
    assert_eq!(deny_hook.on_error_calls.load(Ordering::SeqCst), 1);
    assert_eq!(deny_hook.after_calls.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn allowlist_and_path_sandbox_hooks_enforce_boundaries() {
    let dir = TempDirGuard::new("tools-core-sandbox");
    let deps = make_deps(&dir);
    let dispatcher =
        ToolDispatcher::with_default_groups(ToolSurfacePolicy::from_groups([ToolGroup::Browser]));

    let disabled_err = dispatcher
        .dispatch(deps.clone(), "ssh_list_servers", json!({}))
        .await
        .expect_err("ssh tool should be blocked by allowlist hook");
    assert_eq!(disabled_err.code.as_deref(), Some("tool_disabled"));

    let traversal_err = dispatcher
        .dispatch(
            deps,
            "browser_open_url",
            json!({ "url": "../../etc/passwd" }),
        )
        .await
        .expect_err("path traversal should be blocked by path sandbox hook");
    assert_eq!(traversal_err.code.as_deref(), Some("path_sandbox_denied"));
}

#[test]
fn mcp_server_for_surface_exposes_only_selected_tools() {
    let dir = TempDirGuard::new("tools-core-mcp-surface");
    let deps = make_deps(&dir);
    let server = BusinessToolsMcpServer::for_surface(
        deps,
        ToolSurfacePolicy::from_groups([ToolGroup::SshTerm]),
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
    let server = BusinessToolsMcpServer::for_surface(
        deps,
        ToolSurfacePolicy::from_groups([ToolGroup::SshTerm]),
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
async fn review_hook_branches_validate_locally_and_delegate_tmux_to_preflight() {
    let dir = TempDirGuard::new("tools-core-review-hook-branches");
    let deps = make_deps(&dir);
    let review_hook = SshSecurityReviewHook;
    let path_hook = PathSandboxHook;

    // ssh_tmux_install 不在 Hook 内盲审假字符串，留给 handler 只读预检后再审真实脚本。
    let mut tmux_ctx = ToolCallContext::new(
        "ssh_tmux_install".to_string(),
        ToolGroup::Ssh,
        deps.clone(),
        json!({ "server_id": "srv-1" }),
    );
    assert!(matches!(
        review_hook.before_call(&mut tmux_ctx).await,
        HookDecision::Continue
    ));

    // ssh_term_send 的 term_id 不存在时本地直接拒绝，不进入远程发送。
    let mut send_ctx = ToolCallContext::new(
        "ssh_term_send".to_string(),
        ToolGroup::SshTerm,
        deps.clone(),
        json!({ "term_id": "term_missing", "text": "ls\r" }),
    );
    match review_hook.before_call(&mut send_ctx).await {
        HookDecision::Deny(err) => assert_eq!(err.code.as_deref(), Some("term_not_found")),
        _ => panic!("missing terminal must be denied locally"),
    }

    // sync_directory 非法目标路径在 Hook 参数校验阶段拒绝。
    let mut sync_ctx = ToolCallContext::new(
        "sync_directory".to_string(),
        ToolGroup::Ssh,
        deps.clone(),
        json!({ "ssh_profile": "srv-1", "source": ".", "destination": "/" }),
    );
    assert!(matches!(
        review_hook.before_call(&mut sync_ctx).await,
        HookDecision::Deny(_)
    ));

    // edit_image 的 chat-image:// 引用交给 handler 解析，不被本地路径沙箱误伤。
    let mut edit_ctx = ToolCallContext::new(
        "edit_image".to_string(),
        ToolGroup::Media,
        deps,
        json!({ "image_path": "chat-image://00000000-0000-0000-0000-000000000000", "prompt": "x" }),
    );
    assert!(matches!(
        path_hook.before_call(&mut edit_ctx).await,
        HookDecision::Continue
    ));
}
