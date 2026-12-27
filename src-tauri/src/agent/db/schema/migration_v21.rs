//! v20 → v21：仅清理已退役的宿主命令审查字段，保留模型库、服务器与执行记录。

use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::{Connection, Transaction};

pub(super) fn verify_shape(conn: &Connection) -> Result<()> {
    super::migration_v20::verify_shape(conn).context("数据库不符合 v21 基线形态")?;
    for sql in [
        "SELECT config_json FROM ssh_servers LIMIT 0",
        "SELECT record_json FROM ssh_audit_log LIMIT 0",
    ] {
        conn.prepare(sql)
            .context("数据库缺少 v21 所需的 SSH 字段")?;
    }
    Ok(())
}

pub(super) fn backup(conn: &Connection, path: &Path) -> Result<()> {
    let target = path.with_extension(format!("pre-v21-{}.sqlite3", uuid::Uuid::new_v4()));
    let target_text = target.to_str().context("v21 backup path must be UTF-8")?;
    conn.execute("VACUUM INTO ?1", [target_text])
        .with_context(|| format!("backup database before v21 migration: {}", target.display()))?;
    Ok(())
}

pub(super) fn migrate(tx: &Transaction<'_>) -> Result<()> {
    // 原先被拒的请求没有退出码，也没有错误。保留未执行事实，避免误作成功的终端
    // 操作展示或在会话清理时将它当作已打开的 tmux 终端。
    tx.execute_batch(
        "UPDATE dispatcher_settings
         SET settings_json = json_remove(settings_json, '$.review')
         WHERE json_type(settings_json, '$.review') IS NOT NULL;

         UPDATE ssh_servers
         SET config_json = json_remove(config_json, '$.reviewEnabled')
         WHERE json_type(config_json, '$.reviewEnabled') IS NOT NULL;

         UPDATE ssh_audit_log
         SET record_json = json_remove(
            CASE WHEN json_type(record_json, '$.review.allowed') = 'false'
                      AND json_extract(record_json, '$.error') IS NULL
                 THEN json_set(record_json, '$.error', '命令未执行')
                 ELSE record_json END,
            '$.review')
         WHERE json_type(record_json, '$.review') IS NOT NULL;",
    )
    .context("清理旧版命令审查字段")
}
