//! v21 → v22：DROP 宿主自带 SSH 审计表 ssh_audit_log（审计职责移交内核，旧数据一并清理）。

use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::{params, Connection, Transaction};

pub(super) fn verify_shape(conn: &Connection) -> Result<()> {
    super::migration_v20::verify_shape(conn).context("数据库不符合 v22 基线形态")?;
    for sql in [
        "SELECT config_json FROM ssh_servers LIMIT 0",
        "SELECT server_id, fingerprint FROM ssh_host_keys LIMIT 0",
    ] {
        conn.prepare(sql)
            .context("数据库缺少 v22 所需的 SSH 配置表")?;
    }
    let audit_tables: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='ssh_audit_log'",
            [],
            |row| row.get(0),
        )
        .context("检查 ssh_audit_log 是否已移除")?;
    if audit_tables != 0 {
        anyhow::bail!("v22 基线不应保留 ssh_audit_log 表");
    }
    Ok(())
}

pub(super) fn backup(conn: &Connection, path: &Path) -> Result<()> {
    let target = path.with_extension(format!("pre-v22-{}.sqlite3", uuid::Uuid::new_v4()));
    let target_text = target.to_str().context("v22 backup path must be UTF-8")?;
    conn.execute("VACUUM INTO ?1", params![target_text])
        .with_context(|| format!("backup database before v22 migration: {}", target.display()))?;
    Ok(())
}

pub(super) fn migrate(tx: &Transaction<'_>) -> Result<()> {
    tx.execute_batch(
        "DROP INDEX IF EXISTS idx_ssh_audit_log_server;
         DROP TABLE IF EXISTS ssh_audit_log;",
    )
    .context("移除宿主 SSH 审计表")
}
