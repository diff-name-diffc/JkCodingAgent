pub(crate) mod app_config;
pub(crate) mod categories;
pub(crate) mod content;
pub(crate) mod kernel_threads;
pub(crate) mod mcp_servers;
pub(crate) mod projects;
pub(crate) mod python_runs;
pub(crate) mod schema;
pub(crate) mod settings;
pub(crate) mod util;

use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result};
use r2d2::Pool;
use r2d2_sqlite::SqliteConnectionManager;

pub use categories::{ChatCategory, ChatCategoryAgentConfig};
pub use kernel_threads::KernelThreadBinding;
pub use python_runs::PythonCodeRunRecord;
pub use settings::{AhaSettingsV2, DispatcherModelConfig, ToolTimeoutSettings};
pub use util::AgentContext;

#[derive(Debug, Clone)]
pub struct DispatcherDb {
    pub(super) pool: Arc<Pool<SqliteConnectionManager>>,
    pub(super) path: PathBuf,
}

impl DispatcherDb {
    pub fn new(path: PathBuf) -> Result<Self> {
        let manager = SqliteConnectionManager::file(&path).with_init(|conn| {
            conn.execute_batch(
                "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;",
            )?;
            Ok(())
        });
        let pool = Pool::builder()
            .max_size(4)
            .build(manager)
            .with_context(|| format!("创建数据库连接池失败：{}", path.display()))?;
        let db = Self {
            pool: Arc::new(pool),
            path,
        };
        db.init()?;
        Ok(db)
    }

    pub(crate) fn pool(&self) -> Arc<Pool<SqliteConnectionManager>> {
        Arc::clone(&self.pool)
    }

    pub(super) fn conn(&self) -> Result<r2d2::PooledConnection<SqliteConnectionManager>> {
        self.pool.get().with_context(|| "获取数据库连接")
    }
}
