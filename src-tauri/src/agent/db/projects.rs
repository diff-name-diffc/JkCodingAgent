//! 受管项目注册表：projects 表的读写与项目级联删除。
//!
//! 项目注册表是应用生命周期配置的一部分（全局权威源，存 SQLite）；
//! 会话等运行数据以 `project_id` 关联本表，项目删除时在同一事务内级联清理。

use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};

use super::kernel_threads::delete_thread_tx;
use super::DispatcherDb;
use crate::project::storage::Project;

const PROJECTS_DDL: &str = "CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    last_opened_at INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0
)";

/// 建表（幂等）。schema.rs 基线建库时调用，DDL 单一出处。
pub(crate) fn ensure_projects_table_tx(tx: &Transaction<'_>) -> Result<()> {
    tx.execute_batch(PROJECTS_DDL)
        .context("create projects table")
}

fn row_to_project(row: &rusqlite::Row<'_>) -> rusqlite::Result<Project> {
    Ok(Project {
        id: row.get(0)?,
        name: row.get(1)?,
        path: row.get(2)?,
        last_opened_at: row.get(3)?,
    })
}

fn thread_ids(conn: &rusqlite::Connection, project_id: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT thread_id FROM kernel_threads WHERE kind = 'project' AND project_id = ?1 ORDER BY thread_id",
    )?;
    let ids = stmt
        .query_map([project_id], |row| row.get(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(ids)
}

impl DispatcherDb {
    pub(crate) fn has_project_path(&self, path: &str) -> Result<bool> {
        self.conn()?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM projects WHERE path = ?1)",
                [path],
                |row| row.get(0),
            )
            .context("查询项目目录失败")
    }

    pub fn list_projects(&self) -> Result<Vec<Project>> {
        let conn = self.conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, path, last_opened_at FROM projects ORDER BY sort_order, rowid",
            )
            .context("prepare list projects")?;
        let projects = stmt
            .query_map([], row_to_project)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .context("load projects")?;
        Ok(projects)
    }

    pub fn find_project(&self, project_id: &str) -> Result<Option<Project>> {
        let conn = self.conn()?;
        conn.query_row(
            "SELECT id, name, path, last_opened_at FROM projects WHERE id = ?1",
            params![project_id],
            row_to_project,
        )
        .optional()
        .context("load project")
    }

    /// 同一路径重复打开时只更新访问时间，项目 id 和已有会话保持不变。
    pub fn register_project(&self, project: &Project) -> Result<Project> {
        self.conn()?
            .query_row(
                "INSERT INTO projects (id, name, path, last_opened_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(path) DO UPDATE SET last_opened_at = excluded.last_opened_at
             RETURNING id, name, path, last_opened_at",
                params![
                    project.id,
                    project.name,
                    project.path,
                    project.last_opened_at
                ],
                row_to_project,
            )
            .context("登记项目失败")
    }

    pub fn touch_project(&self, id: &str, opened_at: i64) -> Result<Project> {
        // 重新打开时将已验证的旧版系统目录别名归一，保证项目 MCP 开关按同一路径查找。
        let root = crate::project::registered_root(self, id)?;
        self.conn()?.query_row(
            "UPDATE projects SET last_opened_at=?2, path=?3 WHERE id=?1 RETURNING id,name,path,last_opened_at",
            params![id, opened_at, root.to_str().context("项目路径不是 UTF-8")?],
            row_to_project,
        ).context("项目不存在或更新打开时间失败")
    }

    pub fn project_session_ids(&self, project_id: &str) -> Result<Vec<String>> {
        let conn = self.conn()?;
        thread_ids(&conn, project_id)
    }

    pub(crate) fn delete_project(&self, project_id: &str, expected_ids: &[String]) -> Result<()> {
        let mut conn = self.conn()?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if thread_ids(&tx, project_id)? != expected_ids {
            anyhow::bail!("项目会话列表已改变，请重新确认删除");
        }
        for id in expected_ids {
            delete_thread_tx(&tx, id)?;
        }
        tx.execute(
            "DELETE FROM app_config WHERE key = 'mcp.enabled.' || ?1",
            [project_id],
        )?;
        if tx.execute("DELETE FROM projects WHERE id = ?1", [project_id])? == 0 {
            anyhow::bail!("项目不存在或已删除：{project_id}");
        }
        tx.commit().context("commit delete project")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_db() -> (DispatcherDb, crate::test_util::TempDirGuard) {
        let dir = crate::test_util::TempDirGuard::new("aha-projects-db");
        (
            DispatcherDb::new(dir.path().join("jkbot.sqlite3")).unwrap(),
            dir,
        )
    }

    fn sample_project(id: &str, path: &str) -> Project {
        Project {
            id: id.to_string(),
            name: format!("项目 {id}"),
            path: path.to_string(),
            last_opened_at: 1_700_000_000,
        }
    }

    #[test]
    fn opening_updates_only_the_selected_project() {
        let (db, root) = test_db();
        let path = root.path().to_str().unwrap();
        db.register_project(&sample_project("a", path)).unwrap();
        db.register_project(&sample_project("b", "/tmp/b")).unwrap();
        let mut duplicate = sample_project("new", path);
        duplicate.last_opened_at = 42;
        let old = db.register_project(&duplicate).unwrap();
        assert_eq!(old.id, "a");
        assert_eq!(old.name, "项目 a");
        assert_eq!(old.last_opened_at, 42);
        let opened = db.touch_project("a", 99).unwrap();
        assert_eq!(opened.last_opened_at, 99);
        let root = root.path().canonicalize().unwrap();
        assert_eq!(opened.path, root.to_str().unwrap());
        db.set_project_mcp_flag(&root, "local", false).unwrap();
        assert!(!db.project_mcp_flags(&root).unwrap()["local"]);
        assert_eq!(
            db.find_project("b").unwrap().unwrap().last_opened_at,
            1_700_000_000
        );
        assert!(db.touch_project("deleted", 101).is_err());
        assert_eq!(db.list_projects().unwrap().len(), 2);
    }

    #[test]
    fn opening_cannot_reassign_an_existing_id() {
        let (db, _root) = test_db();
        db.register_project(&sample_project("a", "/tmp/a")).unwrap();
        assert!(db.register_project(&sample_project("a", "/tmp/b")).is_err());
        assert_eq!(db.find_project("a").unwrap().unwrap().path, "/tmp/a");
    }

    #[test]
    fn delete_project_cascades_sessions_and_keeps_other_projects() {
        let (db, _root) = test_db();
        db.register_project(&sample_project("p1", "/tmp/p1"))
            .unwrap();
        db.register_project(&sample_project("p2", "/tmp/p2"))
            .unwrap();

        let conn = db.conn().unwrap();
        for (thread_id, project) in [("s1", "p1"), ("s2", "p1"), ("s3", "p2")] {
            conn.execute(
                "INSERT INTO kernel_threads (thread_id, kind, category_id, project_id, custom_title, cwd, created_at, updated_at)
                 VALUES (?1, 'project', '', ?2, NULL, '/tmp', '2026-01-01', '2026-01-01')",
                params![thread_id, project],
            )
            .unwrap();
        }
        drop(conn);

        assert!(db.delete_project("p1", &["s1".into()]).is_err());
        assert!(db.find_project("p1").unwrap().is_some());
        let ids = db.project_session_ids("p1").unwrap();
        assert_eq!(ids, vec!["s1", "s2"]);
        db.delete_project("p1", &ids).unwrap();

        let conn = db.conn().unwrap();
        let remaining_p1: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM kernel_threads WHERE project_id = 'p1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining_p1, 0);
        let remaining_p2: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM kernel_threads WHERE project_id = 'p2'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining_p2, 1, "其他项目的会话不受影响");
        drop(conn);
        assert!(db.find_project("p1").unwrap().is_none());
        assert!(db.find_project("p2").unwrap().is_some());

        // 删除不存在的项目显式报错。
        assert!(db.delete_project("missing", &[]).is_err());
    }
}
