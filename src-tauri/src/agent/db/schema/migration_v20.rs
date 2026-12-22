//! v19 → v20：清理已退役的自研 Agent / 工作流 / 子智能体遗留表。

use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, Transaction};

const LEGACY_TABLES: &[&str] = &[
    "dispatcher_tool_completions",
    "dispatcher_tool_artifacts",
    "dispatcher_tool_runs",
    "dispatcher_session_summaries",
    "dispatcher_session_token_usage",
    "dispatcher_messages",
    "session_keywords",
    "sub_agent_run_traces",
    "global_sub_agents",
    "sub_agents",
    "workflow_node_activities",
    "workflow_node_runs",
    "workflow_runs",
    "workflow_plans",
    "dispatcher_sessions",
    "dispatcher_settings_v2",
];

pub(super) fn verify_shape(conn: &Connection) -> Result<()> {
    for sql in [
        "SELECT settings_json FROM dispatcher_settings LIMIT 0",
        "SELECT thread_id, kind, category_id, project_id FROM kernel_threads LIMIT 0",
        "SELECT id, name FROM chat_categories LIMIT 0",
        "SELECT category_id, project_directories_json FROM chat_category_agent_configs LIMIT 0",
    ] {
        conn.prepare(sql)
            .context("数据库不符合 v20 内核化基线形态")?;
    }
    Ok(())
}

pub(super) fn backup(conn: &Connection, path: &Path) -> Result<()> {
    let target = path.with_extension(format!("pre-v20-{}.sqlite3", uuid::Uuid::new_v4()));
    let target_text = target.to_str().context("v20 backup path must be UTF-8")?;
    conn.execute("VACUUM INTO ?1", params![target_text])
        .with_context(|| format!("backup database before v20 migration: {}", target.display()))?;
    Ok(())
}

pub(super) fn migrate(tx: &Transaction<'_>) -> Result<()> {
    super::super::kernel_threads::ensure_kernel_threads_table_tx(tx)?;
    for table in LEGACY_TABLES {
        tx.execute_batch(&format!("DROP TABLE IF EXISTS {table};"))
            .with_context(|| format!("drop legacy table {table}"))?;
    }
    // 清理指向已退役旧会话的图片索引与 Python 运行记录（保留所有配置表与 kernel_threads）。
    tx.execute_batch(
        "
        DELETE FROM chat_images
        WHERE workspace_id NOT IN (SELECT thread_id FROM kernel_threads);
        DELETE FROM python_code_runs
        WHERE workspace_id NOT IN (SELECT thread_id FROM kernel_threads);
        ",
    )
    .context("delete orphaned legacy chat_images and python_code_runs")?;
    Ok(())
}
