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
    services: AgentServices,
}

struct AgentServices {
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
            services: AgentServices {
                config,
                mcp_registry,
                ssh_manager,
                log_snapshots: crate::agent::log_snapshot::LogSnapshotManager::new(),
                term_registry,
                db,
            },
        })
    }

    pub(crate) fn db(&self) -> &DispatcherDb {
        &self.services.db
    }

    pub(crate) fn agent_config(&self) -> DispatcherAgentConfig {
        self.services.config.clone()
    }

    pub(crate) fn mcp_registry(&self) -> McpRegistry {
        self.services.mcp_registry.clone()
    }

    pub(crate) fn ssh_manager(&self) -> SshSessionManager {
        self.services.ssh_manager.clone()
    }

    pub(crate) fn log_snapshots(&self) -> crate::agent::log_snapshot::LogSnapshotManager {
        self.services.log_snapshots.clone()
    }

    /// SSH 交互终端会话表（业务工具面与级联清理共用同一单例）。
    pub(crate) fn term_registry(&self) -> crate::ssh_tool::term::TermSessionRegistry {
        self.services.term_registry.clone()
    }

    /// 校验前端传入的项目路径：canonicalize 后必须位于应用数据目录之下，
    /// 或是已注册项目的路径。
    pub(crate) async fn validate_project_workspace(
        &self,
        project_path: &str,
    ) -> std::result::Result<PathBuf, String> {
        let raw = PathBuf::from(project_path.trim());
        let root_dir = self.services.config.root_dir.clone();
        let db = self.services.db.clone();
        tokio::task::spawn_blocking(move || -> std::result::Result<PathBuf, String> {
            let canonical = raw
                .canonicalize()
                .map_err(|error| format!("错误：项目路径无效或不存在：{error}"))?;
            if canonical.starts_with(&root_dir) {
                return Ok(canonical);
            }
            let projects = db
                .list_projects()
                .map_err(|error| format!("错误：加载项目列表失败：{error}"))?;
            let registered = projects.iter().any(|project| {
                let registered_path = PathBuf::from(&project.path);
                registered_path == canonical
                    || registered_path
                        .canonicalize()
                        .ok()
                        .is_some_and(|resolved| resolved == canonical)
            });
            if registered {
                Ok(canonical)
            } else {
                Err("错误：项目路径不在已注册的工作区范围内".to_string())
            }
        })
        .await
        .map_err(|error| format!("错误：校验项目路径任务失败：{error}"))?
    }
}
