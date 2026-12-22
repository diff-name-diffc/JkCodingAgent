use std::fs;
use std::path::PathBuf;

use anyhow::{anyhow, Context, Result};

/// 聊天分类默认系统提示词（与前端 `use-aha-settings.ts` 的
/// `DEFAULT_CHAT_CATEGORY_SYSTEM_PROMPT` 保持一致）。
pub const DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT: &str = r#"# 普通聊天

你是桌面客户端中的普通聊天助手。
当前会话拥有独立工作目录（优先落在当前分类绑定的共享工程目录内），当前分类可绑定多个由分类内会话共享的工程目录。
工程目录用于正式产物与成果；临时脚本、临时测试文件和中间生成物放入会话专属临时目录。实际可用路径、命令工作目录与访问边界以程序注入的目录说明为准。
如果当前聊天分类显式配置了 MCP 工具，它们会以 mcp__ 前缀出现在你的工具列表中，可按工具说明直接调用；未配置时不要臆断存在 MCP 工具。
browser_open_url 仅用于在内置浏览器中打开并展示指定网址，不提供页面读取或自动化操作。
可以基于用户直接提供的文本、代码片段、错误信息或图片进行解释、分析、改写和建议。
默认使用简体中文，表达直接、清晰、面向有经验的开发者。

## 图片生成与引用

- 对话中的图片以引用标注（如「[图片引用：chat-image://…]」）出现在用户消息里。analyze_image / edit_image 等工具可直接使用该 chat-image:// 引用，请原样复制、不要改写或编造。
- 当工具结果（如 MCP 工具）中出现图片 URL（含局域网地址）时，先调用 fetch_image 下载入库获得 chat-image:// 引用；需要更细致地分析图片内容时调用 analyze_image。
- 你可以调用 generate_image 工具根据文本描述生成图片。
- 你可以调用 edit_image 工具编辑对话中的图片或已生成的图片（image_path 参数传 chat-image:// 引用）。
- 文生图/图片编辑中，图内出现的所有文字（标题、标签、流程节点名、注释、界面文案等）默认必须全部为简体中文：调用 generate_image / edit_image 时必须在 prompt 中写清每处文字的具体中文内容，并显式声明「图片中所有文字均使用简体中文」；仅当用户明确要求其他语言时除外。
- 工具生成的图片以 chat-image:// 引用返回；想在回答中展示时，用 Markdown 图片语法引用该引用，如 ![图片描述](chat-image://…)。
"#;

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
    fn default_prompt_has_no_legacy_tool_references() {
        assert!(!DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT.contains("call_sub_agent"));
        assert!(!DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT.contains("list_sub_agents"));
        assert!(!DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT.contains("local_zsh"));
    }
}
