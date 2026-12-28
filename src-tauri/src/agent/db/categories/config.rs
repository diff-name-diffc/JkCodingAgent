//! 聊天分类的智能体配置读写。

use anyhow::{Context, Result};
use rusqlite::{params, Connection, TransactionBehavior};

use super::ChatCategoryAgentConfig;
use crate::agent::db::schema::{backfill_chat_category_agent_configs_tx, current_category_prompt};
use crate::agent::db::util::now;
use crate::agent::db::DispatcherDb;
use crate::agent::tools_core::surface::{normalize_tool_names, BUSINESS_TOOLS_OFF};

impl DispatcherDb {
    /// 回合与业务调用只读取目标分类。权限损坏必须报错，不能按「空列表 = 全量」处理。
    pub(crate) fn chat_turn_config(&self, category_id: &str) -> Result<(Vec<String>, String)> {
        let (raw, prompt): (String, String) = self
            .conn()?
            .query_row(
                "SELECT allowed_tools_json, system_prompt FROM chat_category_agent_configs WHERE category_id = ?1",
                [category_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .with_context(|| format!("无法读取聊天分类 {category_id} 的工具配置"))?;
        let mut tools: Vec<String> = serde_json::from_str(&raw).with_context(|| {
            format!("聊天分类 {category_id} 的工具配置已损坏，请在设置中重新选择")
        })?;
        normalize_tool_names(&mut tools);
        Ok((tools, current_category_prompt(category_id, prompt)))
    }

    pub fn list_chat_category_agent_configs(&self) -> Result<Vec<ChatCategoryAgentConfig>> {
        let conn = self.conn()?;
        let configs = read_chat_category_agent_configs(&conn)?;
        let category_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM chat_categories", [], |row| row.get(0))
            .context("count chat categories")?;
        let complete = usize::try_from(category_count)
            .map(|count| configs.len() == count)
            .unwrap_or(false);
        if complete {
            return Ok(configs);
        }
        drop(configs);
        drop(conn);
        let mut conn = self.conn()?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .context("begin backfill chat category agent configs")?;
        backfill_chat_category_agent_configs_tx(&tx)?;
        repair_corrupt_chat_category_agent_configs_tx(&tx)?;
        tx.commit()
            .context("commit backfill chat category agent configs")?;
        read_chat_category_agent_configs(&conn)
    }

    pub fn save_chat_category_agent_configs(
        &self,
        configs: &[ChatCategoryAgentConfig],
    ) -> Result<Vec<ChatCategoryAgentConfig>> {
        let mut conn = self.conn()?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .context("begin save chat category agent configs")?;
        backfill_chat_category_agent_configs_tx(&tx)?;
        repair_corrupt_chat_category_agent_configs_tx(&tx)?;
        let ts = now();
        for config in configs {
            let allowed_tools_json = serde_json::to_string(&config.allowed_tools)
                .with_context(|| format!("serialize tools for category {}", config.category_id))?;
            let changed = tx
                .execute(
                    "UPDATE chat_category_agent_configs
                     SET allowed_tools_json = ?1, system_prompt = ?2, updated_at = ?3
                     WHERE category_id = ?4",
                    params![
                        allowed_tools_json,
                        config.system_prompt,
                        ts,
                        config.category_id,
                    ],
                )
                .with_context(|| format!("update category agent config {}", config.category_id))?;
            if changed == 0 {
                anyhow::bail!("聊天分类不存在或缺少配置：{}", config.category_id);
            }
        }
        let saved = read_chat_category_agent_configs(&tx)?;
        tx.commit()
            .context("commit save chat category agent configs")?;
        Ok(saved)
    }
}

fn read_chat_category_agent_configs(conn: &Connection) -> Result<Vec<ChatCategoryAgentConfig>> {
    let mut stmt = conn
        .prepare(
            "SELECT c.id, c.name, cfg.allowed_tools_json, cfg.system_prompt, cfg.created_at, cfg.updated_at
             FROM chat_categories c
             INNER JOIN chat_category_agent_configs cfg ON cfg.category_id = c.id
             ORDER BY c.sort_order ASC, c.created_at ASC",
        )
        .context("prepare list chat category agent configs")?;
    let rows = stmt.query_map([], map_chat_category_agent_config)?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .context("list chat category agent configs")
}

/// 写路径自愈：损坏的列表按显式禁用修复，避免补行或保存其他分类时恢复权限。
fn repair_corrupt_chat_category_agent_configs_tx(tx: &rusqlite::Transaction<'_>) -> Result<()> {
    let mut stmt = tx
        .prepare("SELECT category_id, allowed_tools_json FROM chat_category_agent_configs")
        .context("prepare chat category agent config corruption scan")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut corrupt = Vec::new();
    for row in rows {
        let (category_id, allowed_tools_json) =
            row.context("scan chat category agent config row")?;
        if serde_json::from_str::<Vec<String>>(&allowed_tools_json).is_err() {
            corrupt.push(category_id);
        }
    }
    drop(stmt);

    if corrupt.is_empty() {
        return Ok(());
    }
    let ts = now();
    let allowed_tools_json = serde_json::to_string(&[BUSINESS_TOOLS_OFF])?;
    for category_id in corrupt {
        tx.execute(
            "UPDATE chat_category_agent_configs
             SET allowed_tools_json = ?1, updated_at = ?2
             WHERE category_id = ?3",
            params![allowed_tools_json, ts, category_id],
        )
        .with_context(|| format!("repair corrupt allowed_tools for category {category_id}"))?;
        eprintln!("警告：聊天分类 {category_id} 的 allowed_tools JSON 损坏，已禁用业务工具");
    }
    Ok(())
}

fn parse_category_json_list(category_id: &str, field: &str, raw: &str) -> Vec<String> {
    match serde_json::from_str::<Vec<String>>(raw) {
        Ok(value) => value,
        Err(error) => {
            eprintln!(
                "警告：聊天分类 {category_id} 的 {field} 解析失败（{error}），本次禁用业务工具"
            );
            vec![BUSINESS_TOOLS_OFF.into()]
        }
    }
}

fn map_chat_category_agent_config(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ChatCategoryAgentConfig> {
    let category_id: String = row.get(0)?;
    let allowed_tools_json: String = row.get(2)?;
    let mut allowed_tools =
        parse_category_json_list(&category_id, "allowed_tools_json", &allowed_tools_json);
    normalize_tool_names(&mut allowed_tools);
    let system_prompt = current_category_prompt(&category_id, row.get(3)?);
    Ok(ChatCategoryAgentConfig {
        category_id,
        category_name: row.get(1)?,
        allowed_tools,
        system_prompt,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
    })
}
