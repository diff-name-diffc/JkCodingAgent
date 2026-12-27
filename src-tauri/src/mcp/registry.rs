//! MCP 注册表：按作用域缓存「全局 ∪ 项目」合并后的服务器状态与工具清单快照。
//!
//! 作用域见 [`super::McpScope`]：`Global` 只合并全局注册表（所有聊天共享），
//! `Project` 再并入项目级 `mcp.json`（同名项目覆盖全局）。
//!
//! 子模块按变化原因划分：
//! - `config`：作用域配置加载/合并与快照新鲜度；
//! - `resolve`：静态配置解析（传输推断、字段校验、cwd 规则、工具规范名）；
//! - `check`：连通性检查、工具清单拉取与作用域状态汇总。

mod check;
mod config;
pub(crate) mod resolve;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use parking_lot::RwLock;

use check::{aggregate_server_statuses, build_status, check_server};
use config::{is_fresh, load_merged_config};

use crate::mcp::{McpAggregateStatus, McpConfig, McpScope, McpSnapshot, McpStatus};

const MCP_REFRESH_MAX_AGE: Duration = Duration::from_secs(300);

#[derive(Clone)]
pub struct McpRegistry {
    cache: Arc<RwLock<HashMap<McpScope, McpSnapshot>>>,
    db: crate::agent::db::DispatcherDb,
}

impl McpRegistry {
    /// DB 是全局注册表的唯一权威源，构造期强制持有。
    pub fn new(db: crate::agent::db::DispatcherDb) -> Self {
        Self {
            cache: Arc::new(RwLock::new(HashMap::new())),
            db,
        }
    }

    /// 清空全部作用域缓存（全局注册表变更影响全局与所有项目的合并结果）。
    pub fn invalidate_all(&self) {
        self.cache.write().clear();
    }

    pub(crate) fn set_project_enabled(
        &self,
        root: &std::path::Path,
        name: &str,
        enabled: bool,
    ) -> Result<(), String> {
        let scope = McpScope::Project(root.to_path_buf());
        let config = self.load_merged_mcp_config(&scope)?;
        if !config.servers.contains_key(name) {
            return Err(format!("MCP 服务不存在：{name}"));
        }
        self.db
            .set_project_mcp_flag(root, name, enabled)
            .map_err(|e| format!("{e:#}"))?;
        self.cache.write().remove(&scope);
        Ok(())
    }

    pub(crate) fn load_merged_mcp_config(&self, scope: &McpScope) -> Result<McpConfig, String> {
        config::load_merged_config(&self.db, scope)?.config
    }

    pub async fn ensure_recent(&self, scope: &McpScope) -> Result<McpSnapshot, String> {
        if let Some(snapshot) = self.cached_for_scope(scope) {
            if is_fresh(
                snapshot.status.checked_at,
                current_timestamp_millis(),
                MCP_REFRESH_MAX_AGE,
            ) {
                return Ok(snapshot);
            }
        }

        self.refresh(scope).await
    }

    pub fn cached_for_scope(&self, scope: &McpScope) -> Option<McpSnapshot> {
        self.cache.read().get(scope).cloned()
    }

    pub async fn refresh(&self, scope: &McpScope) -> Result<McpSnapshot, String> {
        let db = self.db.clone();
        let scope_for_load = scope.clone();
        let loaded = tokio::task::spawn_blocking(move || load_merged_config(&db, &scope_for_load))
            .await
            .map_err(|error| error.to_string())??;

        let checked_at = current_timestamp_millis();
        let status: McpStatus = match loaded.config {
            Ok(config) => {
                let mut statuses = Vec::new();
                let cwd_base = match scope {
                    McpScope::Global => None,
                    McpScope::Project(path) => Some(path.as_path()),
                };

                for (server_name, server_config) in config.servers {
                    statuses.push(
                        check_server(cwd_base, &server_name, server_config)
                            .await
                            .status,
                    );
                }

                statuses.sort_by(|left, right| left.name.cmp(&right.name));
                let aggregate = aggregate_server_statuses(&statuses);

                build_status(
                    scope,
                    loaded.project_path.as_deref(),
                    loaded.config_path.as_deref(),
                    aggregate,
                    checked_at,
                    statuses,
                    None,
                )
            }
            Err(config_error) => build_status(
                scope,
                loaded.project_path.as_deref(),
                loaded.config_path.as_deref(),
                McpAggregateStatus::InvalidConfig,
                checked_at,
                Vec::new(),
                Some(config_error),
            ),
        };

        let snapshot = McpSnapshot::new(status);
        self.cache.write().insert(scope.clone(), snapshot.clone());
        Ok(snapshot)
    }
}

fn current_timestamp_millis() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
