//! 内核线程的客户端业务绑定表（`kernel_threads`）。
//!
//! 会话历史、消息记录、压缩状态、子 Agent 轨迹全部以 `tnbs-agent` 内核（`ListThreads` / `GetThread`）为唯一权威；
//! 本表仅记录桌面端特有的轻量元数据：
//! - 普通聊天的**会话分类（`category_id`）**归属（分类决定系统提示词、工具面与共享工程目录）
//! - 线程所属空间（`kind`: `"chat"` | `"project"` | `"architecture"`）
//! - 可选自定义标题（`custom_title`，未设置时使用内核 `first_user_message` 派生标题）

use std::collections::HashMap;

use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};

use super::util::now;
use super::DispatcherDb;

pub const KERNEL_INSTANCE_ID_KEY: &str = "kernel.instance_id";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelThreadBinding {
    pub thread_id: String,
    pub kind: String,
    pub category_id: String,
    pub project_id: String,
    pub custom_title: Option<String>,
    pub cwd: String,
    pub created_at: String,
    pub updated_at: String,
}

pub(crate) fn ensure_kernel_threads_table_tx(tx: &Transaction<'_>) -> Result<()> {
    tx.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS kernel_threads (
            thread_id    TEXT PRIMARY KEY,
            kind         TEXT NOT NULL DEFAULT 'chat',
            category_id  TEXT NOT NULL DEFAULT '',
            project_id   TEXT NOT NULL DEFAULT '',
            custom_title TEXT,
            cwd          TEXT NOT NULL DEFAULT '',
            created_at   TEXT NOT NULL,
            updated_at   TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_kernel_threads_kind_category
            ON kernel_threads(kind, category_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_kernel_threads_kind_project
            ON kernel_threads(kind, project_id, updated_at DESC);
        ",
    )
    .context("ensure kernel_threads table")
}

impl DispatcherDb {
    /// 获取或生成跨重启稳定的 `x-tnbs-instance-id`。
    pub fn get_or_create_kernel_instance_id(&self) -> Result<String> {
        if let Some(raw) = self.get_app_config_json(KERNEL_INSTANCE_ID_KEY)? {
            if let Ok(parsed) = serde_json::from_str::<String>(&raw) {
                let trimmed = parsed.trim();
                if !trimmed.is_empty() {
                    return Ok(trimmed.to_string());
                }
            }
        }
        let generated = format!("jk-{}", uuid::Uuid::new_v4());
        let encoded = serde_json::to_string(&generated)?;
        self.set_app_config_json(KERNEL_INSTANCE_ID_KEY, &encoded)?;
        Ok(generated)
    }

    pub fn upsert_kernel_thread_binding(&self, binding: &KernelThreadBinding) -> Result<()> {
        let conn = self.conn()?;
        conn.execute(
            "INSERT INTO kernel_threads (
                thread_id, kind, category_id, project_id, custom_title, cwd, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(thread_id) DO UPDATE SET
                kind = excluded.kind,
                category_id = excluded.category_id,
                project_id = excluded.project_id,
                custom_title = COALESCE(excluded.custom_title, kernel_threads.custom_title),
                cwd = CASE WHEN excluded.cwd = '' THEN kernel_threads.cwd ELSE excluded.cwd END,
                updated_at = excluded.updated_at",
            params![
                binding.thread_id,
                binding.kind,
                binding.category_id,
                binding.project_id,
                binding.custom_title,
                binding.cwd,
                binding.created_at,
                binding.updated_at,
            ],
        )
        .context("upsert kernel_threads binding")?;
        Ok(())
    }

    pub fn get_kernel_thread_binding(
        &self,
        thread_id: &str,
    ) -> Result<Option<KernelThreadBinding>> {
        let conn = self.conn()?;
        conn.query_row(
            "SELECT thread_id, kind, category_id, project_id, custom_title, cwd, created_at, updated_at
             FROM kernel_threads
             WHERE thread_id = ?1",
            params![thread_id],
            |row| {
                Ok(KernelThreadBinding {
                    thread_id: row.get(0)?,
                    kind: row.get(1)?,
                    category_id: row.get(2)?,
                    project_id: row.get(3)?,
                    custom_title: row.get(4)?,
                    cwd: row.get(5)?,
                    created_at: row.get(6)?,
                    updated_at: row.get(7)?,
                })
            },
        )
        .optional()
        .context("get kernel_threads binding")
    }

    pub fn load_all_kernel_thread_bindings(&self) -> Result<HashMap<String, KernelThreadBinding>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT thread_id, kind, category_id, project_id, custom_title, cwd, created_at, updated_at
             FROM kernel_threads",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(KernelThreadBinding {
                thread_id: row.get(0)?,
                kind: row.get(1)?,
                category_id: row.get(2)?,
                project_id: row.get(3)?,
                custom_title: row.get(4)?,
                cwd: row.get(5)?,
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })?;
        let mut map = HashMap::new();
        for item in rows {
            let b = item?;
            map.insert(b.thread_id.clone(), b);
        }
        Ok(map)
    }

    pub fn set_kernel_thread_category(&self, thread_id: &str, category_id: &str) -> Result<()> {
        let conn = self.conn()?;
        let ts = now();
        let updated = conn.execute(
            "UPDATE kernel_threads SET category_id = ?1, updated_at = ?2 WHERE thread_id = ?3",
            params![category_id, ts, thread_id],
        )?;
        if updated == 0 {
            conn.execute(
                "INSERT INTO kernel_threads (thread_id, kind, category_id, project_id, custom_title, cwd, created_at, updated_at)
                 VALUES (?1, 'chat', ?2, '', NULL, '', ?3, ?3)",
                params![thread_id, category_id, ts],
            )?;
        }
        Ok(())
    }

    pub fn rename_kernel_thread(&self, thread_id: &str, custom_title: Option<&str>) -> Result<()> {
        let conn = self.conn()?;
        let ts = now();
        let cleaned = custom_title.map(str::trim).filter(|s| !s.is_empty());
        conn.execute(
            "UPDATE kernel_threads SET custom_title = ?1, updated_at = ?2 WHERE thread_id = ?3",
            params![cleaned, ts, thread_id],
        )?;
        Ok(())
    }

    pub fn touch_kernel_thread(&self, thread_id: &str) -> Result<()> {
        let conn = self.conn()?;
        conn.execute(
            "UPDATE kernel_threads SET updated_at = ?1 WHERE thread_id = ?2",
            params![now(), thread_id],
        )?;
        Ok(())
    }

    pub fn delete_kernel_thread_binding(&self, thread_id: &str) -> Result<()> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM python_code_runs WHERE workspace_id = ?1",
            params![thread_id],
        )?;
        tx.execute(
            "DELETE FROM chat_images WHERE workspace_id = ?1",
            params![thread_id],
        )?;
        tx.execute(
            "DELETE FROM kernel_threads WHERE thread_id = ?1",
            params![thread_id],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn delete_kernel_thread_bindings_for_project(
        &self,
        project_id: &str,
    ) -> Result<Vec<String>> {
        let conn = self.conn()?;
        let mut stmt =
            conn.prepare("SELECT thread_id FROM kernel_threads WHERE project_id = ?1")?;
        let ids: Vec<String> = stmt
            .query_map(params![project_id], |row| row.get(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);
        conn.execute(
            "DELETE FROM kernel_threads WHERE project_id = ?1",
            params![project_id],
        )?;
        Ok(ids)
    }

    pub fn get_kernel_thread_category_config(
        &self,
        thread_id: &str,
    ) -> Result<Option<super::ChatCategoryAgentConfig>> {
        let Some(binding) = self.get_kernel_thread_binding(thread_id)? else {
            return Ok(None);
        };
        if binding.category_id.trim().is_empty() {
            return Ok(None);
        }
        let all = self.list_chat_category_agent_configs()?;
        Ok(all
            .into_iter()
            .find(|cfg| cfg.category_id == binding.category_id))
    }
}
