//! 聊天图片索引表（`chat_images`）的访问与图片目录清理。

use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use rusqlite::params;
use uuid::Uuid;

/// 删除会话图片目录（事务提交后 best-effort 执行；NotFound 容忍）。
pub(super) fn remove_chat_image_dir(dir: &Path) -> Result<()> {
    match std::fs::remove_dir_all(dir) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => {
            Err(error).with_context(|| format!("remove chat image dir {}", dir.display()))
        }
    }
}

impl super::DispatcherDb {
    /// 按 image_id 查索引行中的落盘路径（无行返回 None）。索引是图片文件
    /// 的唯一登记簿，`resolve_chat_image_by_id` 以此实现 O(1) 解析。
    pub(crate) fn chat_image_path(&self, image_id: &str) -> Result<Option<PathBuf>> {
        let conn = self.conn()?;
        let mut stmt = conn
            .prepare("SELECT path FROM chat_images WHERE image_id = ?1")
            .context("prepare chat image path lookup")?;
        let mut rows = stmt
            .query(params![image_id])
            .context("query chat image path")?;
        match rows.next().context("advance chat image path cursor")? {
            Some(row) => Ok(Some(PathBuf::from(row.get::<_, String>(0)?))),
            None => Ok(None),
        }
    }

    /// 保存即登记（统一入口见 `crate::chat_images::save_image`）：写入一行
    /// message_id 为 NULL 的索引记录。含同步 SQLite I/O，调用方须在阻塞线程执行。
    pub(crate) fn register_chat_image(
        &self,
        registration: &crate::chat_images::ChatImageRegistration,
        path: &Path,
    ) -> Result<()> {
        self.conn()?
            .execute(
                "INSERT INTO chat_images (
                    id, image_id, workspace_id, message_id, segment_index, path,
                    width, height, mime_type, source, generation_prompt, created_at
                 )
                 VALUES (?1, ?2, ?3, NULL, 0, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(image_id) DO UPDATE SET
                    workspace_id = excluded.workspace_id,
                    path = excluded.path,
                    width = excluded.width,
                    height = excluded.height,
                    mime_type = excluded.mime_type,
                    source = excluded.source,
                    generation_prompt = excluded.generation_prompt",
                params![
                    Uuid::new_v4().to_string(),
                    registration.image_id,
                    registration.workspace_id,
                    path.to_string_lossy(),
                    registration.width.map(i64::from),
                    registration.height.map(i64::from),
                    registration.mime_type,
                    registration.source,
                    registration.generation_prompt,
                    chrono::Utc::now().to_rfc3339(),
                ],
            )
            .context("register chat image")?;
        Ok(())
    }
}
