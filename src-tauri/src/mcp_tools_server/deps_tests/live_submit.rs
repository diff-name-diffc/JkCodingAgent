//! 真实内核、真实 HTTP MCP、回环模拟模型。只读临时库中的空 SSH 配置。
use super::*;
use crate::agent::config::DispatcherAgentConfig;
use crate::kernel::client::KernelGrpcClient;
use crate::kernel::process::KernelProcessManager;
use crate::kernel::proto::v1::*;
use crate::kernel::turn_config::build_turn_config;
use crate::mcp::McpRegistry;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::time::{timeout, Duration};

const TOOL: &str = "mcp__jk-tools__ssh_list_servers";

async fn mock_model(listener: TcpListener, token: &str, turn_id: &str) {
    for call in 0..2 {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut reader = BufReader::new(&mut stream);
        let mut line = String::new();
        reader.read_line(&mut line).await.unwrap();
        assert!(line.starts_with("POST /v1/responses "));
        let mut length = 0;
        loop {
            line.clear();
            assert_ne!(reader.read_line(&mut line).await.unwrap(), 0);
            assert!(!line.contains(token) && !line.contains(turn_id));
            if line == "\r\n" {
                break;
            }
            if let Some(len) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                length = len.trim().parse().unwrap();
            }
        }
        assert!((1..=1024 * 1024).contains(&length));
        let mut buf = vec![0; length];
        reader.read_exact(&mut buf).await.unwrap();
        let body = std::str::from_utf8(&buf).unwrap();
        assert!(!body.contains(token) && !body.contains(turn_id));
        let req: Value = serde_json::from_str(body).unwrap();
        let item = if call == 0 {
            assert!(req["tools"]
                .as_array()
                .unwrap()
                .iter()
                .any(|t| t["name"] == TOOL));
            json!({"type":"function_call","id":"fc_1","call_id":"call_1","name":TOOL,"arguments":"{}","status":"completed"})
        } else {
            let output = req["input"]
                .as_array()
                .unwrap()
                .iter()
                .find(|t| t["type"] == "function_call_output" && t["call_id"] == "call_1")
                .unwrap();
            assert_eq!(output["output"], "[]");
            json!({"type":"message","id":"msg_1","role":"assistant","content":[{"type":"output_text","text":"ok"}],"status":"completed"})
        };
        let id = format!("resp_{call}");
        let body: String = [
            json!({"type":"response.created","response":{"id":id,"status":"in_progress","output":[]}}),
            json!({"type":"response.output_item.added","output_index":0,"item":item}),
            json!({"type":"response.output_item.done","output_index":0,"item":item}),
            json!({"type":"response.completed","response":{"id":id,"status":"completed","output":[item]}}),
        ].iter().map(|e|format!("event: {}\ndata: {e}\n\n",e["type"].as_str().unwrap())).collect();
        let response = format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len());
        stream.write_all(response.as_bytes()).await.unwrap();
    }
}

#[tokio::test]
#[ignore = "需要本机 tnbs-agent 和 supervisor 二进制"]
async fn live_submit_turn_calls_bound_ssh_list_servers() {
    let dir = TempDirGuard::new("kernel-submit-mcp");
    let server = make_server(&dir);
    let db = server.deps.db.clone();
    let host = BusinessMcpHttpHost::start(server).await.unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let gateway_url = format!("http://{}/v1", listener.local_addr().unwrap());
    let manager = KernelProcessManager::new(dir.path(), None);
    let (mut client, _) = manager.ensure_started().await.unwrap();
    let identity = KernelGrpcClient::new("smoke".into());
    let (mut binding, _) = chat_context(&dir, "work");
    let create = identity
        .identity_request(
            CreateThreadRequest {
                cwd: binding.cwd.clone(),
            },
            Some("work"),
        )
        .unwrap();
    binding.thread_id = client
        .create_thread(create)
        .await
        .unwrap()
        .into_inner()
        .thread_id;
    db.insert_created_thread(&binding).unwrap();
    let cfg = DispatcherAgentConfig {
        root_dir: dir.path().canonicalize().unwrap(),
        db_path: dir.path().join("mcp.sqlite3"),
    };
    let mut settings = db.get_settings_v2().unwrap();
    settings.chat.chat_model_configs = vec![crate::agent::db::DispatcherModelConfig {
        api_key: "test-key".into(),
        url: gateway_url,
        model: "mock-model".into(),
        active: true,
        ..Default::default()
    }];
    db.save_settings_v2(&settings).unwrap();
    let mut turn = build_turn_config(
        &db,
        &cfg,
        &McpRegistry::new(db.clone()),
        (host.url(), host.token()),
        &binding,
        None,
    )
    .unwrap();
    assert_eq!(turn.mcp_servers.len(), 1);
    assert_eq!(turn.mcp_servers[0].name, "jk-tools");
    let text = "列出服务器配置";
    let _lease = host.turns.bind(&binding.thread_id, &mut turn.mcp_meta);
    let turn_id = turn.mcp_meta[TURN_KEY].clone();
    let req = identity
        .model_request(
            SubmitTurnRequest {
                target: Some(submit_turn_request::Target::ThreadId(binding.thread_id)),
                text: text.into(),
                model: turn.model,
                mcp_servers: turn.mcp_servers,
                mcp_meta: turn.mcp_meta,
                execution_mode: ExecutionMode::Standard as i32,
                ..Default::default()
            },
            &turn.auth,
        )
        .unwrap();
    let mut count = 0;
    let mut completed = false;
    let submit = async {
        use thread_event::Payload;
        let mut stream = client.submit_turn(req).await.unwrap().into_inner();
        while let Some(event) = stream.message().await.unwrap() {
            match event.payload.unwrap() {
                Payload::ToolCallEnd(t) => {
                    assert_eq!(t.call_id, "call_1");
                    assert_eq!(t.name, TOOL);
                    assert!(t.success);
                    assert_eq!(t.output, "[]");
                    count += 1;
                }
                Payload::TurnComplete(t) => {
                    completed = t.last_agent_message.as_deref() == Some("ok")
                }
                Payload::TurnFailed(_) | Payload::Error(_) => panic!("内核调用失败"),
                _ => {}
            }
        }
    };
    let result = timeout(Duration::from_secs(10), async {
        tokio::join!(mock_model(listener, host.token(), &turn_id), submit);
    })
    .await;
    manager.stop().await;
    result.unwrap();
    assert_eq!(count, 1);
    assert!(completed);
}
