//! 通过业务 MCP 同一调度入口覆盖句柄归属、按键和审计反查。仅使用回环 SSH。
use serde_json::{json, Value};
use std::sync::Arc;

use super::support::{fixture, fixture_with, Fixture, ServerBehavior};
use crate::agent::db::DispatcherDb;
use crate::agent::tools_core::{BusinessToolDeps, ToolDispatcher, ToolSurfacePolicy};
use crate::test_util::TempDirGuard;

fn deps(fx: &Fixture, dir: &TempDirGuard, workspace_id: &str) -> Arc<BusinessToolDeps> {
    Arc::new(BusinessToolDeps {
        workspace_id: workspace_id.to_string(),
        session_root: dir.path().to_path_buf(),
        extra_allowed_dirs: vec![],
        db: DispatcherDb::new(dir.path().join(format!("{workspace_id}.sqlite3"))).expect("测试库"),
        ssh_manager: fx.manager.clone(),
        log_snapshots: crate::agent::log_snapshot::LogSnapshotManager::new(),
        term_registry: fx.registry.clone(),
        tool_timeouts: Default::default(),
        image_model: None,
        app_handle: None,
    })
}

async fn call(
    dispatcher: &ToolDispatcher,
    deps: &Arc<BusinessToolDeps>,
    name: &str,
    args: Value,
) -> Value {
    let output = dispatcher
        .dispatch(deps.clone(), name, args)
        .await
        .expect("调度工具");
    serde_json::from_str(&output.text).expect("JSON 结果")
}

#[tokio::test]
async fn ssh_exec_and_tmux_preflight_run_with_default_settings_and_keep_audit() {
    let fx = fixture(true).await;
    let dir = TempDirGuard::new("ssh-exec-dispatch");
    let deps = deps(&fx, &dir, "exec");
    let dispatcher = ToolDispatcher::with_default_groups(ToolSurfacePolicy::all());
    let result = call(
        &dispatcher,
        &deps,
        "ssh_exec",
        json!({
            "server_id": "loop-server", "command": "echo hello"
        }),
    )
    .await;
    assert_eq!(result["exitCode"], 0, "{result}");
    assert!(result["stdout"].as_str().unwrap().contains("hello"));
    let preflight = call(
        &dispatcher,
        &deps,
        "ssh_tmux_install",
        json!({
            "server_id": "loop-server", "sudo": true
        }),
    )
    .await;
    assert_eq!(preflight["alreadyInstalled"], true);
    let records = fx.manager.load_audit_async().await.unwrap().records;
    assert_eq!(records.len(), 2);
    assert_eq!(records[0].command, "echo hello");
    assert_eq!(records[0].exit_code, Some(0));
    assert!(!records[1].elevated);
}

#[tokio::test]
async fn remote_log_discovery_and_snapshot_work_with_default_settings() {
    let fx = fixture_with(ServerBehavior {
        command_output: Some(b"{\"ID\":\"abc12345dead\",\"Names\":\"api\"}\n".to_vec()),
        ..Default::default()
    })
    .await;
    let dir = TempDirGuard::new("ssh-log-dispatch");
    let deps = deps(&fx, &dir, "logs");
    let dispatcher = ToolDispatcher::with_default_groups(ToolSurfacePolicy::all());
    let discovery = call(
        &dispatcher,
        &deps,
        "ssh_log_discover",
        json!({"server_id":"loop-server"}),
    )
    .await;
    let source = &discovery["containers"][0]["source"];
    assert_eq!(source["container"], "abc12345dead", "{discovery}");
    call(
        &dispatcher,
        &deps,
        "ssh_log_snapshot_update",
        json!({"snapshot_id":"api", "sources":[source]}),
    )
    .await;
    let status = call(
        &dispatcher,
        &deps,
        "ssh_log_snapshot_status",
        json!({"snapshot_id":"api", "wait_secs":5}),
    )
    .await;
    assert_eq!(status["update"]["state"], "ready", "{status}");
    assert_eq!(status["current"]["files"][0]["lineCount"], 1);
    let records = fx.manager.load_audit_async().await.unwrap().records;
    assert_eq!(records.len(), 2);
    assert!(records[0].command.starts_with("docker ps "));
    assert!(records[1].command.starts_with("docker logs "));
}

#[tokio::test]
async fn terminal_handles_are_scoped_and_enter_is_sent_once() {
    let fx = fixture(false).await;
    let dir = TempDirGuard::new("ssh-term-dispatch");
    let first = deps(&fx, &dir, "first");
    let second = deps(&fx, &dir, "second");
    let dispatcher = ToolDispatcher::with_default_groups(ToolSurfacePolicy::all());
    let opened = call(
        &dispatcher,
        &first,
        "ssh_term_open",
        json!({"server_id": "loop-server"}),
    )
    .await;
    let id = &opened["term_id"];
    assert_eq!(
        call(&dispatcher, &second, "ssh_term_list", json!({})).await,
        json!([])
    );
    for (name, args) in [
        ("ssh_term_read", json!({"term_id": id})),
        ("ssh_term_send", json!({"term_id": id, "text":"hello"})),
        (
            "ssh_term_resize",
            json!({"term_id": id, "cols":90, "rows":32}),
        ),
        ("ssh_term_close", json!({"term_id": id})),
    ] {
        let err = dispatcher
            .dispatch(second.clone(), name, args)
            .await
            .expect_err(name);
        assert_eq!(err.code.as_deref(), Some("term_not_found"));
    }
    call(
        &dispatcher,
        &first,
        "ssh_term_send",
        json!({"term_id": id, "text":"hello", "enter":true}),
    )
    .await;
    let payload = call(
        &dispatcher,
        &first,
        "ssh_term_read",
        json!({"term_id": id, "wait_ms":3000, "wait_for":"hello", "history_lines":5}),
    )
    .await;
    assert_eq!(payload["wait_status"], "matched");
    assert!(payload["history"].is_object());
    let records = fx.manager.load_audit_async().await.expect("audit").records;
    assert!(records
        .last()
        .expect("send 审计")
        .command
        .ends_with("(6 字符)"));
    assert!(records.iter().all(|r| !r.command.contains("hello")));
    let error = dispatcher
        .dispatch(
            first.clone(),
            "ssh_term_send",
            json!({"term_id": id, "text": ""}),
        )
        .await
        .unwrap_err();
    assert!(error.message.contains("enter=true"));
    call(
        &dispatcher,
        &first,
        "ssh_term_send",
        json!({"term_id": id, "text": "", "enter": true}),
    )
    .await;
    let records = fx.manager.load_audit_async().await.unwrap().records;
    assert!(records.last().unwrap().command.ends_with("(1 字符)"));
    call(&dispatcher, &first, "ssh_term_close", json!({"term_id":id})).await;
}

#[tokio::test]
async fn orphan_tmux_session_reclaimed_via_audit_backfill() {
    let fx = fixture(true).await;
    let dir = TempDirGuard::new("ssh-term-cleanup");
    let deps = deps(&fx, &dir, "orphan-test");
    let dispatcher = ToolDispatcher::with_default_groups(ToolSurfacePolicy::all());
    let mut detached = String::new();
    for kill in [true, false] {
        let opened = call(
            &dispatcher,
            &deps,
            "ssh_term_open",
            json!({"server_id": "loop-server"}),
        )
        .await;
        call(
            &dispatcher,
            &deps,
            "ssh_term_close",
            json!({"term_id": opened["term_id"], "kill_tmux":kill}),
        )
        .await;
        if !kill {
            detached = opened["tmux_session"]
                .as_str()
                .expect("tmux 名称")
                .to_owned();
        }
    }
    assert!(fx.registry.list(None).is_empty());
    assert!(fx.tmux_sessions.lock().contains(&detached));
    fx.registry
        .close_session_terms(&fx.manager, &deps.workspace_id)
        .await;
    assert!(fx.tmux_sessions.lock().is_empty());
    assert_eq!(
        fx.events
            .lock()
            .iter()
            .filter(|event| event.starts_with("exec: tmux kill-session"))
            .count(),
        2,
        "已成功 kill 的会话不应二次回收"
    );
}

#[tokio::test]
async fn invalid_tool_arguments_are_rejected_before_execution() {
    let fx = fixture(false).await;
    let dir = TempDirGuard::new("business-tools-args");
    let deps = deps(&fx, &dir, "args");
    let dispatcher = ToolDispatcher::with_default_groups(ToolSurfacePolicy::all());
    for (name, args) in [
        (
            "ssh_term_open",
            json!({"server_id":"loop-server","tmux":"unexpected"}),
        ),
        (
            "ssh_term_read",
            json!({"term_id":"unknown", "wait_ms":25001}),
        ),
        (
            "ssh_log_search",
            json!({"snapshot_id":"abc", "pattern":"error", "file_ids":[1, "x"]}),
        ),
        (
            "ssh_log_search",
            json!({"snapshot_id":"abc", "pattern":"error", "patterns":["x"]}),
        ),
        ("ssh_log_discover", json!({"local_files":vec!["log";9]})),
        (
            "ssh_exec",
            json!({"server_id":"loop-server", "command":"id", "sudo":"invalid"}),
        ),
        (
            "edit_image",
            json!({"image_path":"x", "prompt":"hello", "width":2}),
        ),
        (
            "browser_open_url",
            json!({"url":"https://example.com", "bad_option":1}),
        ),
    ] {
        let error = dispatcher
            .dispatch(deps.clone(), name, args)
            .await
            .expect_err(name);
        assert_eq!(error.code.as_deref(), Some("invalid_args"), "{name}");
    }
    assert!(fx.events.lock().is_empty());
}

#[tokio::test]
async fn cross_session_tmux_restore_and_quota_do_not_expose_active_handles() {
    let fx = fixture(true).await;
    let mut hidden = Vec::new();
    for _ in 0..4 {
        let params = super::support::open_params();
        hidden.push(fx.registry.open(&fx.manager, params).await.unwrap());
    }
    let mut foreign = super::support::open_params();
    foreign.session_id = "different".into();
    foreign.tmux_session = hidden[0].tmux_session.clone();
    let err = fx.registry.open(&fx.manager, foreign).await.unwrap_err();
    assert!(matches!(err, super::super::TermError::Open(_)));
    let mut foreign = super::support::open_params();
    foreign.session_id = "different".into();
    let err = fx.registry.open(&fx.manager, foreign).await.unwrap_err();
    let super::super::TermError::QuotaExceeded(message) = err else {
        panic!("期待配额拒绝")
    };
    for term in hidden {
        assert!(!message.contains(&term.term_id));
        assert!(!message.contains(&term.tmux_session.unwrap()));
        fx.registry.close(&term.term_id, true).await.unwrap();
    }
}

#[tokio::test]
async fn previous_chat_cannot_reclaim_a_detached_session_restored_elsewhere() {
    let fx = fixture(true).await;
    let dir = TempDirGuard::new("ssh-term-restored");
    let dispatcher = ToolDispatcher::with_default_groups(ToolSurfacePolicy::all());
    let name = "jkagent-restored";
    for owner in ["previous", "current"] {
        let deps = deps(&fx, &dir, owner);
        let opened = call(
            &dispatcher,
            &deps,
            "ssh_term_open",
            json!({"server_id":"loop-server", "tmux_session":name}),
        )
        .await;
        call(
            &dispatcher,
            &deps,
            "ssh_term_close",
            json!({"term_id": opened["term_id"]}),
        )
        .await;
    }
    fx.registry
        .close_session_terms(&fx.manager, "previous")
        .await;
    assert!(fx.tmux_sessions.lock().contains(name));
    fx.registry
        .close_session_terms(&fx.manager, "current")
        .await;
    assert!(fx.tmux_sessions.lock().is_empty());
}
