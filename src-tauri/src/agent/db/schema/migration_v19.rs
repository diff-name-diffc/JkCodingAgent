//! v18 → v19：全面接入 `tnbs-agent` 内核会话，新增 `kernel_threads` 分类/项目绑定表，
//! 解除 `chat_images` / `python_code_runs` 对旧 `dispatcher_messages` 的外键耦合。

use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, Transaction};

pub(super) fn verify_shape(conn: &Connection) -> Result<()> {
    for sql in [
        "SELECT settings_json FROM dispatcher_settings LIMIT 0",
        "SELECT thread_id, kind, category_id, project_id FROM kernel_threads LIMIT 0",
    ] {
        conn.prepare(sql)
            .context("数据库不符合 v19 内核接入基线形态")?;
    }
    Ok(())
}

pub(super) fn backup(conn: &Connection, path: &Path) -> Result<()> {
    let target = path.with_extension(format!("pre-v19-{}.sqlite3", uuid::Uuid::new_v4()));
    let target_text = target.to_str().context("v19 backup path must be UTF-8")?;
    conn.execute("VACUUM INTO ?1", params![target_text])
        .with_context(|| format!("backup database before v19 migration: {}", target.display()))?;
    Ok(())
}

pub(super) fn migrate(tx: &Transaction<'_>) -> Result<()> {
    super::super::kernel_threads::ensure_kernel_threads_table_tx(tx)?;

    // 重建 chat_images 与 python_code_runs：去掉指向已退役 dispatcher_messages 的外键，
    // 使其可直接引用 tnbs-agent 内核的 thread_id 与 TurnItem.id。
    tx.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS chat_images_v19 (
            id TEXT PRIMARY KEY,
            image_id TEXT NOT NULL UNIQUE,
            workspace_id TEXT NOT NULL,
            message_id TEXT,
            segment_index INTEGER NOT NULL DEFAULT 0,
            path TEXT NOT NULL,
            alt TEXT,
            width INTEGER,
            height INTEGER,
            mime_type TEXT,
            source TEXT,
            generation_prompt TEXT,
            created_at TEXT NOT NULL
        );
        INSERT OR IGNORE INTO chat_images_v19
            SELECT id, image_id, workspace_id, message_id, segment_index, path, alt, width, height, mime_type, source, generation_prompt, created_at
            FROM chat_images;
        DROP TABLE chat_images;
        ALTER TABLE chat_images_v19 RENAME TO chat_images;
        CREATE INDEX IF NOT EXISTS idx_chat_images_workspace ON chat_images(workspace_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_chat_images_message ON chat_images(message_id);

        CREATE TABLE IF NOT EXISTS python_code_runs_v19 (
            run_id TEXT NOT NULL,
            workspace_id TEXT NOT NULL,
            message_id TEXT NOT NULL,
            code_block_index INTEGER NOT NULL,
            code_hash TEXT NOT NULL,
            code TEXT NOT NULL,
            status TEXT NOT NULL,
            stdout TEXT NOT NULL DEFAULT '',
            stderr TEXT NOT NULL DEFAULT '',
            installed_packages_json TEXT NOT NULL DEFAULT '[]',
            tool_events_json TEXT NOT NULL DEFAULT '[]',
            explanation_markdown TEXT NOT NULL DEFAULT '',
            error_reason TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (workspace_id, message_id, code_block_index)
        );
        INSERT OR IGNORE INTO python_code_runs_v19
            SELECT run_id, workspace_id, message_id, code_block_index, code_hash, code, status, stdout, stderr, installed_packages_json, tool_events_json, explanation_markdown, error_reason, created_at, updated_at
            FROM python_code_runs;
        DROP TABLE python_code_runs;
        ALTER TABLE python_code_runs_v19 RENAME TO python_code_runs;
        CREATE INDEX IF NOT EXISTS idx_python_code_runs_workspace_updated
            ON python_code_runs(workspace_id, updated_at DESC);
        ",
    )
    .context("migrate chat_images and python_code_runs for v19")?;

    Ok(())
}
