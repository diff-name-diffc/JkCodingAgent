use std::fs;
use std::path::PathBuf;

use anyhow::{anyhow, Context, Result};

pub const DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT: &str =
    include_str!("../../../config/default-chat-system-prompt.txt");

#[derive(Debug, Clone)]
pub struct DispatcherAgentConfig {
    pub root_dir: PathBuf,
    pub db_path: PathBuf,
    pub temperature: f32,
}

pub fn resolve_home_dir() -> Result<PathBuf> {
    let home = dirs::home_dir().ok_or_else(|| anyhow!("failed to resolve home directory"))?;
    Ok(home.join(".jkcodingagent"))
}

impl DispatcherAgentConfig {
    pub fn load() -> Result<Self> {
        let root_dir = resolve_home_dir()?;
        fs::create_dir_all(root_dir.join("skills")).context("create ~/.jkcodingagent/skills")?;

        Ok(Self {
            db_path: root_dir.join("jkbot.sqlite3"),
            root_dir,
            temperature: 0.1,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn home_dir_ends_with_jkcodingagent() {
        let dir = resolve_home_dir().unwrap();
        assert_eq!(
            dir.file_name().and_then(|s| s.to_str()),
            Some(".jkcodingagent")
        );
    }

    #[test]
    fn default_prompt_only_references_live_business_tools() {
        for tool in [
            "browser_open_url",
            "generate_image",
            "edit_image",
            "fetch_image",
        ] {
            assert!(
                DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT.contains(tool),
                "缺少现行工具 {tool}"
            );
        }
        for retired in [
            "analyze_image",
            "call_sub_agent",
            "list_sub_agents",
            "local_zsh",
        ] {
            assert!(
                !DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT.contains(retired),
                "默认提示词仍引用已下线工具 {retired}"
            );
        }
    }
}
