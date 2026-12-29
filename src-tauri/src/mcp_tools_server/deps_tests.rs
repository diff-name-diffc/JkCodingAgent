use super::*;
use crate::agent::db::KernelThreadBinding;
use crate::agent::log_snapshot::LogSnapshotManager;
use crate::agent::tools_core::BusinessToolDeps;
use crate::ssh_tool::term::TermSessionRegistry;
use crate::ssh_tool::SshSessionManager;
use crate::test_util::TempDirGuard;
use serde_json::json;

mod live_submit;

pub(crate) fn make_server(dir: &TempDirGuard) -> BusinessToolsMcpServer {
    let db = crate::agent::db::DispatcherDb::new(dir.path().join("mcp.sqlite3")).unwrap();
    let deps = Arc::new(BusinessToolDeps {
        workspace_id: "template-ws".to_string(),
        session_root: dir.path().join("template-session"),
        extra_allowed_dirs: Vec::new(),
        db: db.clone(),
        ssh_manager: SshSessionManager::new(db.pool()),
        log_snapshots: LogSnapshotManager::new(),
        term_registry: TermSessionRegistry::new(),
        tool_timeouts: Default::default(),
        image_model: None,
        app_handle: None,
    });
    BusinessToolsMcpServer::new(deps, dir.path().to_path_buf())
}

fn chat_context(dir: &TempDirGuard, category: &str) -> (KernelThreadBinding, Value) {
    let root = dir.path().canonicalize().unwrap();
    let cwd = root.join("chat-workspaces").join(category);
    std::fs::create_dir_all(&cwd).unwrap();
    let tid = "thread-1";
    let binding = KernelThreadBinding {
        thread_id: tid.into(),
        kind: "chat".into(),
        category_id: category.into(),
        project_id: String::new(),
        cwd: cwd.display().to_string(),
        custom_title: None,
        created_at: "now".into(),
        updated_at: "now".into(),
    };
    let tnbs = json!({
        "thread_id": tid,
        "extensions": {
            "workspace_id": tid,
            "session_root": ChatWorkspace::session_directory(&root,tid),
            "extra_allowed_dirs": serde_json::to_string(&[&cwd]).unwrap()
        }
    });
    (binding, tnbs)
}

fn bind_turn(turns: &ActiveTurns, thread_id: &str, meta: &mut Value) -> TurnLease {
    let mut extra = HashMap::new();
    let lease = turns.bind(thread_id, &mut extra);
    meta["extensions"][TURN_KEY] = json!(extra[TURN_KEY]);
    lease
}

#[test]
fn only_bound_workspace_and_allowed_tool_can_run() {
    let dir = TempDirGuard::new("mcp-deps-meta");
    let server = make_server(&dir);
    let (binding, mut meta) = chat_context(&dir, "life");
    let _turn = bind_turn(&server.turns, &binding.thread_id, &mut meta);
    let tool = "browser_open_url";
    assert!(server.resolve_call_deps(&meta, tool).is_err());
    server.deps.db.insert_created_thread(&binding).unwrap();
    let deps = server.resolve_call_deps(&meta, tool).unwrap();
    assert_eq!(deps.workspace_id, binding.thread_id);
    assert!(server.resolve_call_deps(&meta, "ssh_exec").is_err());
    assert!(server.resolve_call_deps(&Value::Null, tool).is_err());
    for field in ["workspace_id", "extra_allowed_dirs", "session_root"] {
        let old = meta["extensions"][field].take();
        meta["extensions"][field] = json!("unbound");
        assert!(server.resolve_call_deps(&meta, tool).is_err());
        meta["extensions"][field] = old;
    }
}

#[test]
fn turn_lease_only_allows_its_own_thread_and_lifetime() {
    let turns = ActiveTurns::default();
    let mut meta = HashMap::new();
    let first = turns.bind("t", &mut meta);
    let ext = serde_json::to_value(&meta).unwrap();
    assert!(turns.check("t", &ext).is_ok());
    assert!(turns.check("other", &ext).is_err());
    assert!(ActiveTurns::default().check("t", &ext).is_err());
    let _next = turns.bind("t", &mut meta);
    drop(first);
    assert!(turns.check("t", &ext).is_err());
    assert!(turns
        .check("t", &serde_json::to_value(meta).unwrap())
        .is_ok());
}

fn local_request(host: &BusinessMcpHttpHost) -> reqwest::RequestBuilder {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .unwrap()
        .post(host.url())
        .header("accept", "application/json, text/event-stream")
        .header("mcp-protocol-version", "2025-11-25")
}

#[tokio::test]
async fn http_tool_methods_require_host_token() {
    let dir = TempDirGuard::new("mcp-local-auth");
    let host = BusinessMcpHttpHost::start(make_server(&dir)).await.unwrap();
    for method in ["tools/list", "tools/call"] {
        let response: Value = local_request(&host)
            .json(&json!({
                "jsonrpc":"2.0","id":1,"method":method,
                "params":{"name":"ssh_list_servers","arguments":{}}
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(
            response["error"]["message"], "未授权的业务工具请求",
            "{response}"
        );
    }
}

async fn list_servers(host: &BusinessMcpHttpHost, tnbs: &Value) -> Value {
    local_request(host)
        .header(reqwest::header::AUTHORIZATION, host.token())
        .json(&json!({
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {
                "name": "ssh_list_servers", "arguments": {},
                "_meta": { "tnbs": tnbs }
            }
        }))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap()
}

#[tokio::test]
async fn http_call_uses_bound_workspace_and_rechecks_category_on_every_request() {
    let dir = TempDirGuard::new("mcp-local-call");
    let server = make_server(&dir);
    let db = server.deps.db.clone();
    let (binding, mut meta) = chat_context(&dir, "work");
    db.insert_created_thread(&binding).unwrap();
    let host = BusinessMcpHttpHost::start(server).await.unwrap();

    // 仅列出临时数据库的空配置，不建立 SSH 连接。
    let denied = list_servers(&host, &meta).await;
    assert_eq!(denied["error"]["message"], "缺少业务工具回合上下文");
    let turn = bind_turn(&host.turns, &binding.thread_id, &mut meta);
    let response = list_servers(&host, &meta).await;
    assert!(response.get("error").is_none(), "{response}");
    assert_eq!(response["result"]["content"][0]["text"], "[]", "{response}");

    let mut mismatch = meta.clone();
    mismatch["extensions"]["workspace_id"] = json!("different-thread");
    let denied = list_servers(&host, &mismatch).await;
    assert_eq!(
        denied["error"]["message"], "业务工具工作区与线程不匹配",
        "{denied}"
    );

    // 同一有效 token 和原始请求，在分类收回工具权限后不能继续沿用旧授权。
    db.set_kernel_thread_category(&binding.thread_id, "life")
        .unwrap();
    let denied = list_servers(&host, &meta).await;
    assert_eq!(
        denied["error"]["message"], "当前会话未启用工具 ssh_list_servers",
        "{denied}"
    );
    drop(turn);
    let denied = list_servers(&host, &meta).await;
    assert_eq!(denied["error"]["message"], "业务工具回合已结束或线程不匹配");
}

#[tokio::test]
async fn http_call_aborted_by_client_cleans_up_running_tool_future() {
    use crate::agent::tools_core::ToolDispatcher;
    use crate::agent::tools_core::ToolSurfacePolicy;

    struct NotifyOnDrop(Option<tokio::sync::oneshot::Sender<()>>);
    impl Drop for NotifyOnDrop {
        fn drop(&mut self) {
            if let Some(tx) = self.0.take() {
                let _ = tx.send(());
            }
        }
    }

    let dir = TempDirGuard::new("mcp-local-cancel-cleanup");
    let base = make_server(&dir);
    let deps = base.deps.clone();
    let db = deps.db.clone();
    let (binding, mut meta) = chat_context(&dir, "work");
    db.insert_created_thread(&binding).unwrap();

    let (started_tx, started_rx) = tokio::sync::oneshot::channel();
    let (dropped_tx, dropped_rx) = tokio::sync::oneshot::channel();
    let shared = std::sync::Arc::new(std::sync::Mutex::new((Some(started_tx), Some(dropped_tx))));

    let mut custom = ToolDispatcher::empty(ToolSurfacePolicy::all());
    custom.register_tool(
        crate::agent::tools_core::BusinessToolSpec {
            name: "browser_open_url",
            group: crate::agent::tools_core::ToolGroup::Browser,
            description: "test probe",
            input_schema: json!({
                "type": "object",
                "properties": { "url": { "type": "string" } },
                "required": ["url"]
            }),
        },
        move |ctx| {
            let pair = {
                let mut guard = shared.lock().unwrap_or_else(|e| e.into_inner());
                (guard.0.take(), guard.1.take())
            };
            async move {
                let _guard = NotifyOnDrop(pair.1);
                if let Some(start_tx) = pair.0 {
                    let _ = start_tx.send(());
                }
                crate::shared::cancel::wait_for_explicit_cancel(ctx.cancel_rx).await;
                Err(crate::agent::tool_error::ToolError::cancelled("测试取消"))
            }
        },
    );

    let server =
        BusinessToolsMcpServer::with_dispatcher(deps, dir.path().to_path_buf(), Arc::new(custom));
    let host = BusinessMcpHttpHost::start(server).await.unwrap();
    let turn = bind_turn(&host.turns, &binding.thread_id, &mut meta);
    let url = host.url().to_string();
    let token = host.token().to_string();
    let meta_clone = meta.clone();
    let request_task = tokio::spawn(async move {
        reqwest::Client::new()
            .post(url)
            .header(reqwest::header::AUTHORIZATION, token)
            .header("accept", "application/json, text/event-stream")
            .header("mcp-protocol-version", "2025-11-25")
            .json(&json!({
                "jsonrpc": "2.0", "id": 99, "method": "tools/call",
                "params": {
                    "name": "browser_open_url", "arguments": { "url": "https://example.com" },
                    "_meta": { "tnbs": meta_clone }
                }
            }))
            .send()
            .await
    });

    tokio::time::timeout(std::time::Duration::from_secs(5), started_rx)
        .await
        .expect("tool handler started")
        .expect("started channel");
    request_task.abort();
    tokio::time::timeout(std::time::Duration::from_secs(3), dropped_rx)
        .await
        .expect("aborted MCP request must clean up running tool future")
        .expect("dropped signal sent");
    drop(turn);
}
