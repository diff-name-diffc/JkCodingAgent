//! 会话图片索引。图片 id 不可变，登记与读取都校验会话归属。

use anyhow::{Context, Result};
use rusqlite::{params, OptionalExtension};
use std::path::PathBuf;

use crate::chat_images::StoredImage;

impl super::DispatcherDb {
    pub(crate) fn data_root(&self) -> Result<PathBuf> {
        let root = self
            .path
            .parent()
            .context("找不到数据库目录")?
            .canonicalize()?;
        Ok(root)
    }

    pub(crate) fn chat_image_location(
        &self,
        id: &str,
        workspace: Option<&str>,
    ) -> Result<(String, PathBuf)> {
        self.conn()?.query_row(
            "SELECT workspace_id,path FROM chat_images WHERE image_id=?1 AND (?2 IS NULL OR workspace_id=?2)",
            params![id,workspace],
            |row| Ok((row.get(0)?,PathBuf::from(row.get::<_,String>(1)?))),
        ).optional()?.with_context(||format!("找不到此会话的图片：{id}"))
    }

    pub(crate) fn register_chat_image(
        &self,
        workspace: &str,
        image: &StoredImage,
        source: &str,
        prompt: Option<&str>,
    ) -> Result<()> {
        let changed = self
            .conn()?
            .execute(
                "INSERT INTO chat_images (
                id, image_id, workspace_id, message_id, segment_index, path,
                width, height, mime_type, source, generation_prompt, created_at
             )
             SELECT ?1, ?1, ?2, NULL, 0, ?3, ?4, ?5, ?6, ?7, ?8, ?9
             WHERE EXISTS (SELECT 1 FROM kernel_threads WHERE thread_id=?2)",
                params![
                    image.id,
                    workspace,
                    image.path.to_string_lossy(),
                    image.data.width,
                    image.data.height,
                    image.data.mime,
                    source,
                    prompt,
                    chrono::Utc::now().to_rfc3339()
                ],
            )
            .context("登记会话图片失败")?;
        anyhow::ensure!(changed == 1, "会话不存在或已删除");
        Ok(())
    }
}
