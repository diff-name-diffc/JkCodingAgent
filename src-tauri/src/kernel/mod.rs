//! `tnbs-agent` 内核宿主与 gRPC 适配模块。
//!
//! 组成：
//! - `proto`：`protox` + `tonic-prost-build` 编译 `tnbs/agent/v1/agent.proto`
//! - `types` / `event_mapper`：1:1 遵循内核协议的前端 camelCase DTO 与事件映射
//! - `process`：`tnbs-agent serve` 子进程生命周期、空闲端口分配与 `GetServerInfo` 探活
//! - `client`：64 MiB 解码通道、`x-tnbs-*` 追踪头与 `authorization` 注入
//! - `turn_config`：每回合模型路由、会话分类共享目录与 `ToolSurfacePolicy` 按需 MCP 工具面拼装
//! - `commands` / `commands_stream`：暴露给前端的 `kernel_*` Tauri 命令与 `Channel<KernelStreamPacket>`

pub mod client;
pub mod commands;
pub mod commands_stream;
pub mod event_mapper;
pub mod process;
pub mod proto;
pub mod turn_config;
pub mod types;

use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result};
use tonic::transport::Channel;

use crate::agent::review_gate::ToolReviewContext;
use crate::agent::tool_policy::ToolTimeoutDefaults;
use crate::agent::tools_core::BusinessToolDeps;
use crate::agent::DispatcherState;
use crate::mcp_tools_server::{BusinessMcpHttpHost, BusinessToolsMcpServer};

use client::{KernelGrpcClient, APP_ID};
use process::KernelProcessManager;
use proto::v1::tnbs_agent_client::TnbsAgentClient;
use types::{KernelProcessStatus, KernelServerInfo};

#[derive(Clone)]
pub struct KernelManager {
    inner: Arc<KernelManagerInner>,
}

struct KernelManagerInner {
    process: KernelProcessManager,
    grpc: KernelGrpcClient,
    mcp_host: BusinessMcpHttpHost,
}

impl KernelManager {
    pub async fn new(
        dispatcher: &DispatcherState,
        resource_dir: Option<PathBuf>,
        app_handle: tauri::AppHandle,
    ) -> Result<Self> {
        let db = dispatcher.db().clone();
        let instance_id = tokio::task::spawn_blocking({
            let db = db.clone();
            move || db.get_or_create_kernel_instance_id()
        })
        .await
        .context("读取内核 instance_id 任务失败")?
        .context("初始化内核 instance_id 失败")?;

        let agent_config = dispatcher.agent_config();
        let default_session_root = agent_config
            .root_dir
            .join("plain-chat-browser")
            .join("default");
        let _ = std::fs::create_dir_all(&default_session_root);

        let template_deps = Arc::new(BusinessToolDeps {
            workspace_id: "default".to_string(),
            session_root: default_session_root,
            extra_allowed_dirs: Vec::new(),
            db,
            ssh_manager: dispatcher.ssh_manager(),
            log_snapshots: dispatcher.log_snapshots().clone(),
            term_registry: dispatcher.term_registry(),
            review_context: ToolReviewContext::disabled(),
            tool_timeouts: ToolTimeoutDefaults::default(),
            app_handle: Some(app_handle),
        });

        let mcp_server = BusinessToolsMcpServer::new(template_deps);
        let mcp_host = BusinessMcpHttpHost::start(mcp_server)
            .await
            .context("启动内置业务工具 HTTP MCP 服务失败")?;

        let process = KernelProcessManager::new(&agent_config.root_dir, resource_dir);
        let grpc = KernelGrpcClient::new(instance_id);

        Ok(Self {
            inner: Arc::new(KernelManagerInner {
                process,
                grpc,
                mcp_host,
            }),
        })
    }

    pub fn grpc(&self) -> &KernelGrpcClient {
        &self.inner.grpc
    }

    pub fn process(&self) -> &KernelProcessManager {
        &self.inner.process
    }

    pub fn mcp_http_url(&self) -> &str {
        self.inner.mcp_host.url()
    }

    pub async fn ensure_client(
        &self,
    ) -> Result<(TnbsAgentClient<Channel>, KernelServerInfo), String> {
        let (endpoint, info) = self
            .inner
            .process
            .ensure_started()
            .await
            .map_err(|e| format!("{e:#}"))?;
        let client = KernelGrpcClient::connect_raw(&endpoint).await?;
        Ok((client, info))
    }

    pub async fn status(&self) -> KernelProcessStatus {
        let (running, pid, endpoint, executable_path, server_info, last_error) =
            self.inner.process.snapshot().await;
        KernelProcessStatus {
            running,
            pid,
            endpoint,
            executable_path,
            data_root: self.inner.process.data_root().display().to_string(),
            mcp_http_url: self.inner.mcp_host.url().to_string(),
            app_id: APP_ID.to_string(),
            instance_id: self.inner.grpc.instance_id().to_string(),
            server_info,
            last_error,
        }
    }
}
