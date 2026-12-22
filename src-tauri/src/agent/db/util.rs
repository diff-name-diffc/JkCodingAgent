//! 领域无关的共享常量与助手函数。

use anyhow::{bail, Result};
use chrono::Utc;
use serde::{Deserialize, Serialize};

/// 会话上下文类型（决定模型用途槽位：chat / project）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentContext {
    Project,
    Chat,
}

impl AgentContext {
    pub fn from_wire(raw: &str) -> Result<Self> {
        match raw.trim() {
            "project" => Ok(Self::Project),
            "chat" => Ok(Self::Chat),
            other => bail!("未知的会话上下文类型：{other}"),
        }
    }
}

pub(super) fn now() -> String {
    Utc::now().to_rfc3339()
}
