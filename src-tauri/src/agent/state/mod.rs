use anyhow::{Context, Result};
use std::path::PathBuf;

use super::config::DispatcherAgentConfig;
use super::db::DispatcherDb;
use crate::mcp::McpRegistry;
use crate::ssh_tool::SshSessionManager;

/// 应用级状态聚合器，由 Tauri `.manage()` 托管：持有 DB 连接池、MCP / SSH
/// 管理器、日志快照与终端注册表等跨会话共享资源。
/// 会话与回合本身由 tnbs-agent 内核管理。
pub struct DispatcherState {
    config: DispatcherAgentConfig,
    mcp_registry: McpRegistry,
    ssh_manager: SshSessionManager,
    log_snapshots: crate::agent::log_snapshot::LogSnapshotManager,
    term_registry: crate::ssh_tool::term::TermSessionRegistry,
    db: DispatcherDb,
}

impl DispatcherState {
    pub async fn new() -> Result<Self> {
        let config = tokio::task::spawn_blocking(DispatcherAgentConfig::load)
            .await
            .context("等待智能体配置初始化任务失败")?
            .context("加载智能体配置失败")?;

        let db_path = config.db_path.clone();
        let db = tokio::task::spawn_blocking(move || -> Result<DispatcherDb> {
            DispatcherDb::new(db_path).context("打开本地数据库失败")
        })
        .await
        .context("等待数据库初始化任务失败")??;

        let ssh_manager = SshSessionManager::new(db.pool());
        let term_registry = crate::ssh_tool::term::TermSessionRegistry::new();
        let mcp_registry = McpRegistry::new(db.clone());

        Ok(Self {
            config,
            mcp_registry,
            ssh_manager,
            log_snapshots: crate::agent::log_snapshot::LogSnapshotManager::new(),
            term_registry,
            db,
        })
    }

    pub(crate) fn db(&self) -> &DispatcherDb {
        &self.db
    }

    pub(crate) fn agent_config(&self) -> DispatcherAgentConfig {
        self.config.clone()
    }

    pub(crate) fn mcp_registry(&self) -> McpRegistry {
        self.mcp_registry.clone()
    }

    pub(crate) fn ssh_manager(&self) -> SshSessionManager {
        self.ssh_manager.clone()
    }

    pub(crate) fn log_snapshots(&self) -> crate::agent::log_snapshot::LogSnapshotManager {
        self.log_snapshots.clone()
    }

    /// SSH 交互终端会话表（业务工具面与级联清理共用同一单例）。
    pub(crate) fn term_registry(&self) -> crate::ssh_tool::term::TermSessionRegistry {
        self.term_registry.clone()
    }

    /// Git 和项目级 MCP 只接受登记目录。应用数据目录自身不构成授权。
    pub(crate) async fn validate_project_workspace(
        &self,
        project_path: &str,
    ) -> std::result::Result<PathBuf, String> {
        let raw = project_path.to_owned();
        let db = self.db.clone();
        tokio::task::spawn_blocking(move || {
            let root = crate::project::directory(&raw).map_err(|e| format!("{e:#}"))?;
            if !db.has_project_path(&raw).map_err(|e| format!("{e:#}"))? {
                return Err("项目路径不在已登记的工作区范围内".to_string());
            }
            Ok(root)
        })
        .await
        .map_err(|error| format!("校验项目路径任务失败：{error}"))?
    }
}
