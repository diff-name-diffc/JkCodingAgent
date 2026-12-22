//! `command_gate` 单元测试（本地 mock 审查 HTTP 服务）。

use super::*;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use crate::agent::db::settings::{DispatcherModelConfig, SshReviewConfig};
use crate::agent::db::DispatcherDb;
use crate::ssh_tool::{SshServerConfig, SshToolsConfig};
use crate::test_util::TempDirGuard;

struct MockReviewer {
    base_url: String,
    bodies: Arc<Mutex<Vec<Value>>>,
    content: Arc<Mutex<String>>,
    handle: tokio::task::JoinHandle<()>,
}

impl Drop for MockReviewer {
    fn drop(&mut self) {
        self.handle.abort();
    }
}

async fn start_mock_reviewer(initial: &str) -> MockReviewer {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind mock");
    let addr = listener.local_addr().unwrap();
    let bodies: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let content = Arc::new(Mutex::new(initial.to_string()));
    let b_clone = bodies.clone();
    let c_clone = content.clone();
    let handle = tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            let bodies = b_clone.clone();
            let content = c_clone.clone();
            tokio::spawn(async move {
                let body_bytes = read_body(&mut stream).await;
                if let Ok(value) = serde_json::from_slice::<Value>(&body_bytes) {
                    bodies.lock().unwrap().push(value);
                }
                let reply = content.lock().unwrap().clone();
                let payload = serde_json::to_vec(&serde_json::json!({
                    "choices": [{ "message": { "role": "assistant", "content": reply } }]
                }))
                .unwrap();
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    payload.len()
                );
                let _ = stream.write_all(head.as_bytes()).await;
                let _ = stream.write_all(&payload).await;
                let _ = stream.shutdown().await;
            });
        }
    });
    MockReviewer {
        base_url: format!("http://{addr}/v1"),
        bodies,
        content,
        handle,
    }
}

async fn read_body(stream: &mut tokio::net::TcpStream) -> Vec<u8> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 2048];
    loop {
        let Ok(n) = stream.read(&mut chunk).await else {
            return Vec::new();
        };
        if n == 0 {
            return Vec::new();
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let headers = String::from_utf8_lossy(&buf[..pos]);
            let len = headers
                .lines()
                .filter_map(|line| line.split_once(':'))
                .find(|(k, _)| k.trim().eq_ignore_ascii_case("content-length"))
                .and_then(|(_, v)| v.trim().parse::<usize>().ok())
                .unwrap_or(0);
            if buf.len() >= pos + 4 + len {
                return buf[pos + 4..pos + 4 + len].to_vec();
            }
        }
    }
}

async fn fixture(
    review_enabled: bool,
    auto_approve: bool,
) -> (
    TempDirGuard,
    SshSessionManager,
    ToolReviewContext,
    MockReviewer,
) {
    let mock = start_mock_reviewer("ALLOW").await;
    let dir = TempDirGuard::new("command-gate-test");
    let db = DispatcherDb::new(dir.path().join("test.sqlite3")).expect("open test db");
    let manager = SshSessionManager::new(db.pool());
    manager
        .save_config_async(SshToolsConfig {
            servers: vec![SshServerConfig {
                id: "srv-gate".to_string(),
                name: "gate".to_string(),
                enabled: true,
                host: "127.0.0.1".to_string(),
                port: 22,
                username: "tester".to_string(),
                password: "unused".to_string(),
                auth_method: Default::default(),
                private_key_path: String::new(),
                private_key_passphrase: String::new(),
                description: "测试节点".to_string(),
                tags: vec![],
                review_enabled,
                default_timeout_secs: 120,
                max_output_bytes: 64 * 1024,
            }],
        })
        .await
        .expect("save ssh server");
    let review_context = ToolReviewContext {
        config: Some(SshReviewConfig {
            model_config: DispatcherModelConfig {
                url: mock.base_url.clone(),
                api_key: "test-review-key".to_string(),
                model: "mock-review".to_string(),
                active: true,
                library_id: String::new(),
                max_tokens: None,
                context_window: None,
            },
            system_prompt: crate::agent::db::settings::DEFAULT_REVIEW_SYSTEM_PROMPT.clone(),
        }),
        auto_approve,
        user_task: "全面测试 MCP 工具能力（用户已授权）".to_string(),
    };
    (dir, manager, review_context, mock)
}

async fn run_gate(
    dir: &TempDirGuard,
    manager: &SshSessionManager,
    review_context: &ToolReviewContext,
    command: &str,
    elevate: bool,
    stdin: Option<String>,
) -> Result<Option<SshAuditReview>, ToolError> {
    authorize_ssh_command(SshCommandGateRequest {
        manager,
        workspace: dir.path(),
        workspace_id: "ws-gate-test",
        session_title: "门禁测试会话",
        server_id: "srv-gate",
        session_id: "sess-gate-test",
        tool_name: "ssh_exec",
        command,
        stdin,
        elevate,
        args: &serde_json::json!({ "intent": "验证提权与 stdin 透传" }),
        screen_context: None,
        review_context,
        cancel_rx: None,
    })
    .await
}

#[tokio::test]
async fn allow_path_sends_full_context_without_max_tokens_cap() {
    let (dir, manager, rc, mock) = fixture(true, false).await;
    let out = run_gate(
        &dir,
        &manager,
        &rc,
        "cat; whoami",
        true,
        Some("stdin-line-1\n".to_string()),
    )
    .await
    .expect("review allowed");
    assert!(out.unwrap().allowed);
    let bodies = mock.bodies.lock().unwrap();
    assert_eq!(bodies.len(), 1);
    assert!(
        bodies[0].get("max_tokens").is_none(),
        "审查请求不得设置 max_tokens 上限"
    );
    let user_text = bodies[0]["messages"][1]["content"].as_str().unwrap();
    assert!(user_text.contains("stdin-line-1"), "stdin 必须送审");
    assert!(
        user_text.contains("全面测试 MCP 工具能力"),
        "用户任务必须送审"
    );
    assert!(
        user_text.contains("验证提权与 stdin 透传"),
        "intent 必须送审"
    );
    assert_eq!(bodies[0]["enable_thinking"], serde_json::json!(false));
}

#[tokio::test]
async fn auto_approve_releases_confirmable_elevated_deny_but_blocks_disaster() {
    let (dir, manager, rc, mock) = fixture(true, true).await;
    *mock.content.lock().unwrap() = "DENY: 提权修改系统状态需要确认".to_string();

    let allowed = run_gate(&dir, &manager, &rc, "whoami; id", true, None)
        .await
        .expect("auto_approve releases elevated deny")
        .unwrap();
    assert!(allowed.allowed && allowed.user_approved);

    let before = mock.bodies.lock().unwrap().len();
    let disaster = run_gate(&dir, &manager, &rc, "rm -rf /", true, None)
        .await
        .expect_err("never_confirmable always blocked");
    assert_eq!(disaster.code.as_deref(), Some("refused"));
    assert_eq!(
        mock.bodies.lock().unwrap().len(),
        before,
        "灾难命令本地硬阻断，不依赖审查模型"
    );

    *mock.content.lock().unwrap() = "".to_string();
    let failed = run_gate(&dir, &manager, &rc, "whoami", true, None)
        .await
        .expect_err("empty review output must fail closed even in auto_approve");
    assert!(
        failed.message.contains("审查服务异常"),
        "unexpected: {}",
        failed.message
    );
}

#[tokio::test]
async fn non_auto_approve_denial_guides_confirmation_and_review_disabled_elevation() {
    let (dir, manager, rc, mock) = fixture(true, false).await;
    *mock.content.lock().unwrap() = "DENY: 需要谨慎评估".to_string();
    let err = run_gate(&dir, &manager, &rc, "whoami", true, None)
        .await
        .expect_err("manual mode blocks until user confirms");
    assert_eq!(err.code.as_deref(), Some("refused"));
    assert!(err.message.contains(USER_CONFIRM_MARKER));
    assert!(err.message.contains("免审"));

    drop(manager);
    let dir2 = TempDirGuard::new("command-gate-review-off");
    let db = DispatcherDb::new(dir2.path().join("test.sqlite3")).unwrap();
    let manager2 = SshSessionManager::new(db.pool());
    manager2
        .save_config_async(SshToolsConfig {
            servers: vec![SshServerConfig {
                id: "srv-gate".into(),
                name: "gate".into(),
                enabled: true,
                host: "127.0.0.1".into(),
                port: 22,
                username: "tester".into(),
                password: "unused".into(),
                auth_method: Default::default(),
                private_key_path: String::new(),
                private_key_passphrase: String::new(),
                description: String::new(),
                tags: vec![],
                review_enabled: false,
                default_timeout_secs: 120,
                max_output_bytes: 64 * 1024,
            }],
        })
        .await
        .unwrap();
    assert!(run_gate(&dir2, &manager2, &rc, "ls", false, None)
        .await
        .unwrap()
        .is_none());
    assert!(run_gate(&dir2, &manager2, &rc, "id", true, None)
        .await
        .is_err());
}
