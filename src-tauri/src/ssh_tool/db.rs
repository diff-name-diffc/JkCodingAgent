//! SSH 全局配置的 SQLite 存取层。
//!
//! SSH 服务器由宿主全局管理，所有项目和聊天共用同一份配置。

use std::collections::HashSet;
use std::sync::Arc;

use chrono::Utc;
use r2d2::Pool;
use r2d2_sqlite::SqliteConnectionManager;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};

use super::{SshAuditLog, SshAuditRecord, SshServerConfig, SshToolsConfig, AUDIT_RECORD_LIMIT};

pub type SharedPool = Arc<Pool<SqliteConnectionManager>>;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct HostKeyChange {
    pub pinned: String,
    pub presented: String,
}

fn host_key_pin(conn: &Connection, server_id: &str) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT fingerprint FROM ssh_host_keys WHERE server_id = ?1",
        [server_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(|error| format!("读取 SSH 主机指纹失败：{error}"))
}

/// SSH 配置 / 主机密钥 / 审计在全局库中的三张表。
/// 供 schema.rs 基线建库时调用（CREATE IF NOT EXISTS 幂等）。
pub(crate) fn ensure_ssh_tables_tx(tx: &rusqlite::Transaction<'_>) -> rusqlite::Result<()> {
    tx.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS ssh_servers (
            id TEXT PRIMARY KEY,
            config_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ssh_host_keys (
            server_id TEXT PRIMARY KEY,
            fingerprint TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ssh_audit_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL,
            server_id TEXT NOT NULL,
            record_json TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_ssh_audit_log_server
        ON ssh_audit_log(server_id, id DESC);
        ",
    )
}

/// 基于共享连接池的 SSH 配置读写。所有方法阻塞且短小，调用方负责放入
/// `spawn_blocking`（与既有命令层约定一致）。
#[derive(Clone)]
pub struct SshDb {
    pool: SharedPool,
}

impl SshDb {
    pub fn new(pool: SharedPool) -> Self {
        Self { pool }
    }

    fn conn(&self) -> Result<r2d2::PooledConnection<SqliteConnectionManager>, String> {
        self.pool
            .get()
            .map_err(|error| format!("获取 SSH 配置数据库连接失败：{error}"))
    }

    pub fn load_config(&self) -> Result<SshToolsConfig, String> {
        let conn = self.conn()?;
        load_config_on(&conn)
    }

    /// 全量替换服务器列表（设置页保存语义：以提交的列表为准）。
    ///
    /// 返回本次被删除的服务器 id 列表，供调用方级联清理绑定资源
    /// （备忘录文件在提交后 best-effort 清理，见 `save_config_async`）。
    /// 同事务内顺带清理被删服务器在 `ssh_host_keys` / `ssh_audit_log`
    /// 中的行（此前整表替换语义会留下孤儿行）。
    pub fn save_servers(&self, servers: &[SshServerConfig]) -> Result<Vec<String>, String> {
        let mut conn = self.conn()?;
        let tx = conn
            .transaction()
            .map_err(|error| format!("保存 SSH 服务器配置失败：{error}"))?;

        let mut stmt = tx
            .prepare("SELECT id FROM ssh_servers")
            .map_err(|error| format!("保存 SSH 服务器配置失败：{error}"))?;
        let existing: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| format!("保存 SSH 服务器配置失败：{error}"))?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|error| format!("保存 SSH 服务器配置失败：{error}"))?;
        drop(stmt);

        tx.execute("DELETE FROM ssh_servers", [])
            .map_err(|error| format!("保存 SSH 服务器配置失败：{error}"))?;
        let now = Utc::now().to_rfc3339();
        for server in servers {
            let config_json = serde_json::to_string(server)
                .map_err(|error| format!("序列化 SSH 服务器配置失败：{error}"))?;
            tx.execute(
                "INSERT INTO ssh_servers (id, config_json, updated_at) VALUES (?1, ?2, ?3)",
                params![server.id, config_json, now],
            )
            .map_err(|error| format!("保存 SSH 服务器配置失败：{error}"))?;
        }

        let kept: HashSet<&str> = servers.iter().map(|server| server.id.as_str()).collect();
        let removed: Vec<String> = existing
            .into_iter()
            .filter(|id| !kept.contains(id.as_str()))
            .collect();
        for server_id in &removed {
            tx.execute(
                "DELETE FROM ssh_host_keys WHERE server_id = ?1",
                params![server_id],
            )
            .map_err(|error| format!("清理被删服务器的主机密钥记录失败：{error}"))?;
            tx.execute(
                "DELETE FROM ssh_audit_log WHERE server_id = ?1",
                params![server_id],
            )
            .map_err(|error| format!("清理被删服务器的审计记录失败：{error}"))?;
        }

        tx.commit()
            .map_err(|error| format!("保存 SSH 服务器配置失败：{error}"))?;
        Ok(removed)
    }

    /// 读取指定已启用服务器的完整配置。
    pub fn find_enabled_server(&self, server_id: &str) -> Result<SshServerConfig, String> {
        let conn = self.conn()?;
        load_config_on(&conn)?
            .servers
            .into_iter()
            .find(|server| server.enabled && server.id == server_id)
            .ok_or_else(|| format!("未找到已启用的 SSH server：{server_id}"))
    }

    /// 首次连接和变更确认共用同一事务，避免并发连接在读取与写入间抢先更换指纹。
    pub(super) fn check_host_key(
        &self,
        server_id: &str,
        presented: String,
        approved: Option<HostKeyChange>,
    ) -> Result<Option<HostKeyChange>, String> {
        let mut conn = self.conn()?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|error| format!("开始 SSH 主机指纹校验失败：{error}"))?;
        let current = host_key_pin(&tx, server_id)?;
        match current {
            Some(pinned) if pinned == presented => return Ok(None),
            Some(pinned) => {
                let change = HostKeyChange { pinned, presented };
                if approved.as_ref() != Some(&change) {
                    return Ok(Some(change));
                }
                tx.execute(
                    "UPDATE ssh_host_keys SET fingerprint = ?2, updated_at = ?3 WHERE server_id = ?1",
                    params![server_id, change.presented, Utc::now().to_rfc3339()],
                )
            }
            None if approved.is_some() => return Err("原 SSH 主机指纹已移除，请重新测试连接".into()),
            None => tx.execute(
                "INSERT INTO ssh_host_keys (server_id, fingerprint, updated_at) VALUES (?1, ?2, ?3)",
                params![server_id, presented, Utc::now().to_rfc3339()],
            ),
        }
        .map_err(|error| format!("写入 SSH 主机指纹失败：{error}"))?;
        tx.commit()
            .map_err(|error| format!("提交 SSH 主机指纹失败：{error}"))?;
        Ok(None)
    }

    pub fn append_audit_record(&self, record: &SshAuditRecord) -> Result<(), String> {
        let conn = self.conn()?;
        append_audit_record_on(&conn, record)
    }

    pub fn list_audit(&self) -> Result<SshAuditLog, String> {
        let conn = self.conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT record_json FROM ssh_audit_log
                 ORDER BY id DESC LIMIT ?1",
            )
            .map_err(|error| format!("读取 SSH 审计记录失败：{error}"))?;
        let mut records = stmt
            .query_map(params![AUDIT_RECORD_LIMIT as i64], |row| {
                row.get::<_, String>(0)
            })
            .map_err(|error| format!("读取 SSH 审计记录失败：{error}"))?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|error| format!("读取 SSH 审计记录失败：{error}"))?
            .into_iter()
            .map(|raw| serde_json::from_str::<SshAuditRecord>(&raw))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| format!("解析 SSH 审计记录失败：{error}"))?;
        records.reverse();
        Ok(SshAuditLog { records })
    }
}

fn load_config_on(conn: &Connection) -> Result<SshToolsConfig, String> {
    let mut stmt = conn
        .prepare("SELECT config_json FROM ssh_servers ORDER BY id")
        .map_err(|error| format!("读取 SSH 服务器配置失败：{error}"))?;
    let servers = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| format!("读取 SSH 服务器配置失败：{error}"))?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| format!("读取 SSH 服务器配置失败：{error}"))?
        .into_iter()
        .map(|raw| serde_json::from_str::<SshServerConfig>(&raw))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("解析 SSH 服务器配置失败：{error}"))?;
    Ok(SshToolsConfig { servers })
}

fn append_audit_record_on(conn: &Connection, record: &SshAuditRecord) -> Result<(), String> {
    let record_json = serde_json::to_string(record)
        .map_err(|error| format!("序列化 SSH 审计记录失败：{error}"))?;
    conn.execute(
        "INSERT INTO ssh_audit_log (created_at, server_id, record_json) VALUES (?1, ?2, ?3)",
        params![record.created_at, record.server_id, record_json],
    )
    .map_err(|error| format!("写入 SSH 审计记录失败：{error}"))?;
    // 修剪历史，保留最近 AUDIT_RECORD_LIMIT 条。
    conn.execute(
        "DELETE FROM ssh_audit_log
         WHERE id NOT IN (SELECT id FROM ssh_audit_log ORDER BY id DESC LIMIT ?1)",
        params![AUDIT_RECORD_LIMIT as i64],
    )
    .map(|_| ())
    .map_err(|error| format!("修剪 SSH 审计记录失败：{error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_root() -> (PathBuf, crate::test_util::TempDirGuard) {
        let guard = crate::test_util::TempDirGuard::new("aha-ssh-db");
        (guard.path().to_path_buf(), guard)
    }

    fn server(id: &str, host: &str, username: &str) -> SshServerConfig {
        SshServerConfig {
            id: id.to_string(),
            name: String::new(),
            enabled: true,
            host: host.to_string(),
            port: 22,
            username: username.to_string(),
            password: "secret".to_string(),
            auth_method: Default::default(),
            private_key_path: String::new(),
            private_key_passphrase: String::new(),
            description: String::new(),
            tags: Vec::new(),
            default_timeout_secs: 30,
            max_output_bytes: 64 * 1024,
        }
    }

    fn audit_record(created_at: &str, server_id: &str) -> SshAuditRecord {
        SshAuditRecord {
            created_at: created_at.to_string(),
            workspace_path: "/tmp/ws".to_string(),
            workspace_id: "ws".to_string(),
            session_title: "t".to_string(),
            server_id: server_id.to_string(),
            session_id: "s".to_string(),
            command: "ls".to_string(),
            exit_code: Some(0),
            stdout: String::new(),
            stderr: String::new(),
            duration_ms: Some(1),
            truncated: false,
            interactive_blocked: false,
            prompt_hint: None,
            elevated: false,
            error: None,
        }
    }

    #[test]
    fn db_roundtrip_servers_host_keys_and_audit() {
        let (root, _guard) = temp_root();
        let db = crate::agent::db::DispatcherDb::new(root.join("jkbot.sqlite3")).unwrap();
        let ssh_db = SshDb::new(db.pool());

        ssh_db
            .save_servers(&[
                server("alpha", "10.0.0.1", "root"),
                server("beta", "10.0.0.2", "ops"),
            ])
            .unwrap();
        let config = ssh_db.load_config().unwrap();
        assert_eq!(config.servers.len(), 2);
        assert_eq!(config.servers[0].id, "alpha");

        assert!(ssh_db.find_enabled_server("beta").is_ok());
        assert!(ssh_db.find_enabled_server("missing").is_err());

        let check = |presented: &str, approval| {
            ssh_db
                .check_host_key("alpha", presented.into(), approval)
                .unwrap()
        };
        assert_eq!(check("first", None), None);
        assert_eq!(check("first", None), None);
        let change = check("second", None).unwrap();
        assert_eq!(change.pinned, "first");
        assert_eq!(change.presented, "second");
        // 下一次握手收到第三个指纹，或用户确认期间记录已经改变，都不得覆盖。
        let third = check("third", Some(change.clone())).unwrap();
        assert_eq!(third.pinned, "first");
        assert_eq!(check("second", Some(change)), None);
        assert_eq!(check("third", Some(third)).unwrap().pinned, "second");
        assert_eq!(check("second", None), None);

        for index in 0..(AUDIT_RECORD_LIMIT + 10) {
            let mut record = audit_record("2026-01-01T00:00:00Z", "alpha");
            record.command = format!("cmd-{index}");
            ssh_db.append_audit_record(&record).unwrap();
        }
        let log = ssh_db.list_audit().unwrap();
        assert_eq!(log.records.len(), AUDIT_RECORD_LIMIT);
        assert_eq!(log.records.last().unwrap().command, "cmd-109");

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn save_servers_reports_removed_ids_and_cascades_attached_rows() {
        let (root, _guard) = temp_root();
        let db = crate::agent::db::DispatcherDb::new(root.join("jkbot.sqlite3")).unwrap();
        let ssh_db = SshDb::new(db.pool());

        // 首次保存：无旧行，差集为空。
        let removed = ssh_db
            .save_servers(&[
                server("alpha", "10.0.0.1", "root"),
                server("beta", "10.0.0.2", "ops"),
            ])
            .unwrap();
        assert!(removed.is_empty());

        // 被删服务器 alpha 留有主机密钥与审计行。
        assert_eq!(
            ssh_db
                .check_host_key("alpha", "aa:bb".into(), None)
                .unwrap(),
            None
        );
        assert_eq!(
            ssh_db.check_host_key("beta", "cc:dd".into(), None).unwrap(),
            None
        );
        ssh_db
            .append_audit_record(&audit_record("2026-01-01T00:00:00Z", "alpha"))
            .unwrap();
        ssh_db
            .append_audit_record(&audit_record("2026-01-02T00:00:00Z", "beta"))
            .unwrap();

        // 第二次保存删掉 alpha：返回差集，且附属行同事务清理。
        let removed = ssh_db
            .save_servers(&[server("beta", "10.0.0.2", "ops")])
            .unwrap();
        assert_eq!(removed, vec!["alpha".to_string()]);
        assert_eq!(
            host_key_pin(&ssh_db.conn().unwrap(), "alpha").unwrap(),
            None
        );
        assert_eq!(
            host_key_pin(&ssh_db.conn().unwrap(), "beta").unwrap(),
            Some("cc:dd".into())
        );
        let log = ssh_db.list_audit().unwrap();
        assert_eq!(log.records.len(), 1);
        assert_eq!(log.records[0].server_id, "beta");

        // 幂等：重复保存同一列表不再产生差集。
        let removed = ssh_db
            .save_servers(&[server("beta", "10.0.0.2", "ops")])
            .unwrap();
        assert!(removed.is_empty());

        std::fs::remove_dir_all(&root).ok();
    }
}
