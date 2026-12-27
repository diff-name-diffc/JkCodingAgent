//! 内核线程的客户端业务绑定表（`kernel_threads`）。
//!
//! 会话历史、消息记录、压缩状态、子 Agent 轨迹全部以 `tnbs-agent` 内核（`ListThreads` / `GetThread`）为唯一权威；
//! 本表仅记录桌面端特有的轻量元数据：
//! - 普通聊天的**会话分类（`category_id`）**归属（分类决定系统提示词、工具面与共享工程目录）
//! - 线程所属空间（`kind`: `"chat"` | `"project"` | `"architecture"`）
//! - 可选自定义标题（`custom_title`，未设置时使用内核 `first_user_message` 派生标题）

use std::collections::HashMap;

use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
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

fn read_binding(row: &rusqlite::Row<'_>) -> rusqlite::Result<KernelThreadBinding> {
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
}

fn insert_binding(conn: &rusqlite::Connection, binding: &KernelThreadBinding) -> Result<()> {
    conn.execute(
        "INSERT INTO kernel_threads (
            thread_id, kind, category_id, project_id, custom_title, cwd, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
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
    .context("insert kernel_threads binding")?;
    Ok(())
}

/// 线程及其宿主记录必须同一事务删除。项目删除复用该路径。
pub(super) fn delete_thread_tx(tx: &Transaction<'_>, thread_id: &str) -> Result<()> {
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
    Ok(())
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

    /// 内核创建线程与本地事务之间，项目或分类可能已被删除。
    pub(crate) fn insert_created_thread(&self, binding: &KernelThreadBinding) -> Result<()> {
        let mut conn = self.conn()?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let valid: bool = tx.query_row(
            "SELECT CASE ?1
                WHEN 'project' THEN EXISTS(SELECT 1 FROM projects WHERE id = ?2)
                WHEN 'chat' THEN EXISTS(SELECT 1 FROM chat_categories WHERE id = ?3)
                ELSE ?1 = 'architecture'
             END",
            params![binding.kind, binding.project_id, binding.category_id],
            |row| row.get(0),
        )?;
        if !valid {
            anyhow::bail!("会话所属项目或分类已不存在");
        }
        insert_binding(&tx, binding)?;
        tx.commit().context("commit kernel thread binding")
    }

    #[cfg(test)]
    pub(crate) fn upsert_kernel_thread_binding(&self, binding: &KernelThreadBinding) -> Result<()> {
        let conn = self.conn()?;
        insert_binding(&conn, binding)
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
            read_binding,
        )
        .optional()
        .context("get kernel_threads binding")
    }

    /// 仅查询当前内核页（最多 200 项），避免切换页时反复读取全部绑定。
    pub fn load_kernel_thread_bindings<'a>(
        &self,
        thread_ids: impl ExactSizeIterator<Item = &'a str>,
    ) -> Result<HashMap<String, KernelThreadBinding>> {
        if thread_ids.len() == 0 {
            return Ok(HashMap::new());
        }
        let conn = self.conn()?;
        let placeholders = vec!["?"; thread_ids.len()].join(",");
        let mut stmt = conn.prepare(&format!(
            "SELECT thread_id, kind, category_id, project_id, custom_title, cwd, created_at, updated_at
             FROM kernel_threads WHERE thread_id IN ({placeholders})"
        ))?;
        let rows = stmt.query_map(rusqlite::params_from_iter(thread_ids), read_binding)?;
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
            "UPDATE kernel_threads SET category_id = ?1, updated_at = ?2
             WHERE thread_id = ?3 AND kind = 'chat'
               AND (?1 = '' OR EXISTS(SELECT 1 FROM chat_categories WHERE id = ?1))",
            params![category_id, ts, thread_id],
        )?;
        if updated == 0 {
            anyhow::bail!("普通聊天会话或目标分类不存在");
        }
        Ok(())
    }

    pub fn touch_kernel_thread(&self, thread_id: &str) -> Result<()> {
        let conn = self.conn()?;
        if conn.execute(
            "UPDATE kernel_threads SET updated_at = ?1 WHERE thread_id = ?2",
            params![now(), thread_id],
        )? == 0
        {
            anyhow::bail!("线程不存在或已删除");
        }
        Ok(())
    }

    pub(crate) fn backfill_thread_cwd(&self, thread_id: &str, cwd: &str) -> Result<()> {
        let changed = self.conn()?.execute(
            "UPDATE kernel_threads SET cwd = ?1 WHERE thread_id = ?2 AND (cwd = '' OR cwd = ?1)",
            params![cwd, thread_id],
        )?;
        if changed == 0 {
            anyhow::bail!("线程已删除或工作目录已改变");
        }
        Ok(())
    }

    pub fn delete_kernel_thread_binding(&self, thread_id: &str) -> Result<()> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        delete_thread_tx(&tx, thread_id)?;
        tx.commit()?;
        Ok(())
    }

    /// Python 只读取本线程的共享目录，避免每次运行都解析所有分类和模型提示词。
    pub(crate) fn chat_python_directories(&self, thread_id: &str) -> Result<Option<Vec<String>>> {
        let (kind, category, raw): (String, String, Option<String>) = self.conn()?.query_row(
            "SELECT t.kind, t.category_id, cfg.project_directories_json
             FROM kernel_threads t LEFT JOIN chat_category_agent_configs cfg ON cfg.category_id=t.category_id
             WHERE t.thread_id=?1",
            [thread_id],
            |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?)),
        ).with_context(|| format!("读取 Python 执行所属会话失败：{thread_id}"))?;
        if kind != "chat" {
            return Ok(None);
        }
        if category.is_empty() {
            return Ok(Some(Vec::new()));
        }
        let raw = raw.with_context(|| format!("聊天分类 {category} 的共享工程目录配置缺失"))?;
        serde_json::from_str(&raw)
            .map(Some)
            .with_context(|| format!("聊天分类 {category} 的共享工程目录配置 JSON 损坏"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    #[test]
    fn category_updates_cannot_create_or_reclassify_non_chat_threads() {
        let root = TempDirGuard::new("kernel-thread-category");
        let db = DispatcherDb::new(root.path().join("db.sqlite3")).unwrap();
        for kind in ["chat", "architecture"] {
            db.upsert_kernel_thread_binding(&KernelThreadBinding {
                thread_id: kind.into(),
                kind: kind.into(),
                category_id: String::new(),
                project_id: String::new(),
                custom_title: Some("标题".into()),
                cwd: String::new(),
                created_at: now(),
                updated_at: now(),
            })
            .unwrap();
        }
        assert!(db.set_kernel_thread_category("missing", "tech").is_err());
        assert!(db.get_kernel_thread_binding("missing").unwrap().is_none());
        assert!(db
            .set_kernel_thread_category("architecture", "tech")
            .is_err());
        assert!(db.set_kernel_thread_category("chat", "unknown").is_err());
        db.set_kernel_thread_category("chat", "tech").unwrap();
        db.backfill_thread_cwd("chat", "original").unwrap();
        assert!(db.backfill_thread_cwd("chat", "changed").is_err());
        let bindings = db
            .load_kernel_thread_bindings(["chat", "missing"].into_iter())
            .unwrap();
        assert_eq!(bindings.len(), 1);
        assert_eq!(bindings["chat"].category_id, "tech");
        assert_eq!(bindings["chat"].custom_title.as_deref(), Some("标题"));
        assert_eq!(bindings["chat"].cwd, "original");
    }

    #[test]
    fn new_thread_binding_requires_the_project_or_category_to_still_exist() {
        let root = TempDirGuard::new("kernel-create-race");
        let db = DispatcherDb::new(root.path().join("db.sqlite3")).unwrap();
        let mut binding = KernelThreadBinding {
            thread_id: "new".into(),
            kind: "project".into(),
            project_id: "gone".into(),
            category_id: String::new(),
            custom_title: None,
            cwd: root.path().display().to_string(),
            created_at: now(),
            updated_at: now(),
        };
        assert!(db.insert_created_thread(&binding).is_err());
        binding.kind = "chat".into();
        binding.category_id = "gone".into();
        binding.project_id.clear();
        assert!(db.insert_created_thread(&binding).is_err());
        binding.category_id = "tech".into();
        db.insert_created_thread(&binding).unwrap();
        assert_eq!(
            db.get_kernel_thread_binding("new")
                .unwrap()
                .unwrap()
                .category_id,
            "tech"
        );
    }
}
