//! 进程内业务工具 Streamable HTTP MCP 宿主（`127.0.0.1:<动态端口>/mcp`）。
//!
//! `tnbs-agent` 内核通过 `SubmitTurnRequest.mcp_servers` 的 `McpHttpTransport` 连接本服务，
//! 并在每次 `tools/call` 自动注入 `params._meta.tnbs.thread_id` 与 `params._meta.tnbs.extensions`
//! （来自 `SubmitTurnRequest.mcp_meta`），使进程内工具共享热 SSH 连接池、终端会话表与日志快照管理器。

use std::sync::Arc;

use anyhow::{Context, Result};
use hyper_util::rt::{TokioExecutor, TokioIo};
use hyper_util::server::conn::auto::Builder as AutoConnBuilder;
use hyper_util::service::TowerToHyperService;
use rmcp::transport::streamable_http_server::session::local::LocalSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use tokio::net::TcpListener;

use super::{ActiveTurns, BusinessToolsMcpServer};

#[derive(Clone)]
pub struct BusinessMcpHttpHost {
    url: String,
    token: String,
    pub(crate) turns: ActiveTurns,
}

impl BusinessMcpHttpHost {
    pub async fn start(server_template: BusinessToolsMcpServer) -> Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .context("绑定本地业务工具 MCP HTTP 端口失败")?;
        let addr = listener
            .local_addr()
            .context("读取本地业务工具 MCP HTTP 监听地址失败")?;
        let url = format!("http://127.0.0.1:{}/mcp", addr.port());

        // HTTP 传输无状态，回合有效期由内核事件流决定。
        // 关闭 legacy_session_mode 可避免 rmcp LocalSessionManager 默认 5 分钟空闲超时后
        // 回收会话导致内核后续 tools/call 命中 HTTP 404 Session expired；
        // json_response 直接返回 application/json，降低本地环回开销。
        let session_manager = Arc::new(LocalSessionManager::default());
        let config = StreamableHttpServerConfig::default()
            .with_legacy_session_mode(false)
            .with_json_response(true);
        let token = server_template.token.clone();
        let turns = server_template.turns.clone();
        let mcp_service = StreamableHttpService::new(
            move || Ok(server_template.clone()),
            session_manager,
            config,
        );

        tokio::spawn(async move {
            loop {
                let Ok((stream, _peer)) = listener.accept().await else {
                    break;
                };
                let service = TowerToHyperService::new(mcp_service.clone());
                tokio::spawn(async move {
                    let io = TokioIo::new(stream);
                    let _ = AutoConnBuilder::new(TokioExecutor::new())
                        .serve_connection_with_upgrades(io, service)
                        .await;
                });
            }
        });

        Ok(Self { url, token, turns })
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    pub fn url(&self) -> &str {
        &self.url
    }
}
