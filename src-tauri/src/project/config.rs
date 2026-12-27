use anyhow::{Context, Result};
use serde::Deserialize;
use std::{fs, path::Path};

const DEFAULT_COMMIT_PROMPT: &str = "你是一名资深软件工程师，请基于给定的 Git diff 生成提交信息。\n要求：\n1. 使用祈使句，直接描述本次改动。\n2. 第一行格式为 type(scope): summary，尽量不超过 50 个字符。\n3. type 仅使用 feat、fix、refactor、docs、style、test、chore。\n4. 如需补充说明，空一行后用 1-3 行说明原因、影响或验证重点。\n5. 只输出提交信息正文，不要解释，不要 Markdown。";

#[derive(Deserialize)]
struct ProjectConfig {
    git: GitConfig,
}

#[derive(Deserialize)]
struct GitConfig {
    commit_prompt: String,
}

/// 默认配置只在内存中使用，已有文件中的解析错误必须可见。
pub(crate) fn commit_prompt(root: &Path) -> Result<String> {
    let path = crate::shared::path::managed_path(root, &root.join(".jkcodingagent/config.toml"))
        .map_err(anyhow::Error::msg)?;
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(DEFAULT_COMMIT_PROMPT.to_owned())
        }
        Err(error) => {
            return Err(error).with_context(|| format!("读取项目配置失败（{}）", path.display()))
        }
    };
    let config: ProjectConfig =
        toml::from_str(&raw).with_context(|| format!("解析项目配置失败（{}）", path.display()))?;
    Ok(config.git.commit_prompt)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;
    #[test]
    fn missing_project_config_is_read_only_but_invalid_config_is_reported() {
        let tmp = TempDirGuard::new("git-commit-config");
        let dir = tmp.path().join(".jkcodingagent");
        assert_eq!(commit_prompt(tmp.path()).unwrap(), DEFAULT_COMMIT_PROMPT);
        assert!(!dir.exists());
        fs::create_dir(&dir).unwrap();
        let path = dir.join("config.toml");
        fs::write(&path, "[git]\ncommit_prompt = '按项目要求'").unwrap();
        assert_eq!(commit_prompt(tmp.path()).unwrap(), "按项目要求");
        fs::write(&path, "[git").unwrap();
        assert!(commit_prompt(tmp.path()).is_err());
    }
}
