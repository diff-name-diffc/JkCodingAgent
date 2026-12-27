//! 路径沙箱与工具参数提取公共模块（供业务工具核心层使用）。

use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde_json::Value;

pub(crate) fn string_arg(args: &Value, key: &str) -> Option<String> {
    args.get(key)?.as_str().map(str::to_string)
}

pub(crate) fn string_array_arg(args: &Value, key: &str) -> Option<Vec<String>> {
    let values = args.get(key)?.as_array()?;
    Some(
        values
            .iter()
            .filter_map(|value| value.as_str().map(str::to_string))
            .collect(),
    )
}

pub(crate) fn string_list_arg(
    args: &Value,
    single_key: &str,
    list_key: &str,
) -> Result<Vec<String>, String> {
    let mut values = Vec::new();
    if let Some(value) = string_arg(args, single_key) {
        values.push(value);
    }
    if let Some(items) = string_array_arg(args, list_key) {
        values.extend(items);
    }

    let mut seen = HashSet::new();
    values.retain(|value| !value.trim().is_empty() && seen.insert(value.clone()));

    if values.is_empty() {
        Err(format!("错误：缺少必填参数 {single_key} 或 {list_key}"))
    } else {
        Ok(values)
    }
}

pub(crate) fn integer_u64(value: &Value) -> Option<u64> {
    if let Some(int) = value.as_u64() {
        return Some(int);
    }
    let float = value.as_f64()?;
    (float.fract() == 0.0 && float >= 0.0 && float <= u64::MAX as f64).then_some(float as u64)
}

pub(crate) fn usize_arg(args: &Value, key: &str) -> Option<usize> {
    integer_u64(args.get(key)?).map(|value| value as usize)
}

pub(crate) fn u64_arg(args: &Value, key: &str) -> Option<u64> {
    integer_u64(args.get(key)?)
}

pub(crate) fn boolish_arg(args: &Value, key: &str) -> Option<bool> {
    let value = args.get(key)?;
    if let Some(flag) = value.as_bool() {
        return Some(flag);
    }
    value.as_str().map(|flag| flag.eq_ignore_ascii_case("true"))
}

pub(crate) fn bounded_dimension_arg(args: &Value, key: &str) -> Result<Option<u32>, String> {
    let Some(value) = args.get(key).and_then(integer_u64) else {
        return Ok(None);
    };
    if !(256..=4096).contains(&value) {
        return Err(format!("错误：{key} 超出支持范围（256-4096）：{value}"));
    }
    Ok(Some(value as u32))
}

/// 相对路径基于工作区，解析符号链接后始终限制在工作区和显式授权目录内。
pub(crate) fn resolve_path(
    workspace: &Path,
    extra_allowed_dirs: &[PathBuf],
    raw_path: &str,
) -> Result<PathBuf, String> {
    let raw = PathBuf::from(raw_path);
    let joined = if raw.is_absolute() {
        raw
    } else {
        workspace.join(raw)
    };
    let normalized = lexical_normalize(&joined);
    if is_protected_agent_path(&normalized) {
        return Err(protected_path_error(raw_path));
    }

    let candidate = canonicalize_existing_prefix(&normalized)?;
    if is_protected_agent_path(&candidate) {
        return Err(protected_path_error(raw_path));
    }

    let workspace = workspace
        .canonicalize()
        .map_err(|error| format!("错误：解析工作区路径失败：{error}"))?;

    let in_workspace = candidate.starts_with(&workspace);
    let in_extra = extra_allowed_dirs.iter().any(|dir| {
        dir.canonicalize()
            .is_ok_and(|canonical| candidate.starts_with(canonical))
    });

    if !in_workspace && !in_extra {
        let extra = extra_allowed_dirs
            .iter()
            .map(|path| path.display().to_string())
            .collect::<Vec<_>>()
            .join("、");
        return Err(format!(
                "错误：禁止访问工作区之外的路径：{raw_path}。当前工作区：{}；额外授权路径：{}。相对路径以当前工作区为基准。",
                workspace.display(),
                if extra.is_empty() { "无" } else { &extra }
            ));
    }
    Ok(candidate)
}

fn is_protected_agent_path(candidate: &Path) -> bool {
    if let Some(home) = dirs::home_dir() {
        let root = home.join(".jkcodingagent");
        if candidate.starts_with(root.join("jkbot.sqlite3"))
            || candidate.starts_with(root.join("jkbot.sqlite3-wal"))
            || candidate.starts_with(root.join("jkbot.sqlite3-shm"))
            || candidate.starts_with(root.join("ssh-tools"))
            || candidate.starts_with(root.join("ssh-memos"))
        {
            return true;
        }
    }
    let components: Vec<&std::ffi::OsStr> = candidate.iter().collect();
    for (index, component) in components.iter().enumerate() {
        if *component != std::ffi::OsStr::new(".jkcodingagent") {
            continue;
        }
        let rest = &components[index + 1..];
        if rest.first() == Some(&std::ffi::OsStr::new("mcp.json"))
            || has_path_prefix(rest, &["local_env", "ssh"])
        {
            return true;
        }
    }
    false
}

fn has_path_prefix(rest: &[&std::ffi::OsStr], prefix: &[&str]) -> bool {
    rest.len() >= prefix.len()
        && prefix
            .iter()
            .zip(rest)
            .all(|(name, component)| *name == std::ffi::OsStr::new(component))
}

fn protected_path_error(raw_path: &str) -> String {
    format!("错误：禁止访问应用托管的敏感路径（SSH 凭据 / MCP 配置）：{raw_path}")
}

/// 宿主管理的目录或配置文件可以尚未创建，但不能经上级路径或链接重定向。
pub(crate) fn managed_path(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let relative = path.strip_prefix(root).map_err(|_| "路径不在受管目录内")?;
    if relative
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(format!("无效的受管路径：{}", path.display()));
    }
    let expected = canonicalize_existing_prefix(root)?.join(relative);
    if canonicalize_existing_prefix(path)? != expected {
        return Err(format!("受管路径不能重定向到其他位置：{}", path.display()));
    }
    Ok(expected)
}

pub(crate) fn canonicalize_existing_prefix(path: &Path) -> Result<PathBuf, String> {
    let mut missing_components = Vec::new();
    let mut cursor = path;

    loop {
        match fs::symlink_metadata(cursor) {
            Ok(_) => {
                let mut resolved = cursor
                    .canonicalize()
                    .map_err(|error| format!("错误：解析路径失败：{error}"))?;
                for component in missing_components.iter().rev() {
                    resolved.push(component);
                }
                return Ok(resolved);
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let Some(name) = cursor.file_name() else {
                    return Err(format!("错误：解析路径失败：{}", path.display()));
                };
                missing_components.push(name.to_os_string());
                cursor = cursor
                    .parent()
                    .ok_or_else(|| format!("错误：解析路径失败：{}", path.display()))?;
            }
            Err(error) => return Err(format!("错误：读取路径元数据失败：{error}")),
        }
    }
}

pub(crate) fn lexical_normalize(path: &Path) -> PathBuf {
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                let keep = match normalized.components().next_back() {
                    Some(Component::ParentDir) => true,
                    Some(_) => false,
                    None => !normalized.is_absolute(),
                };
                if keep {
                    normalized.push(Component::ParentDir.as_os_str());
                } else {
                    normalized.pop();
                }
            }
            _ => normalized.push(component.as_os_str()),
        }
    }
    normalized
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn lexical_normalize_preserves_leading_parent_dirs() {
        assert_eq!(lexical_normalize(Path::new("../foo")), Path::new("../foo"));
        assert_eq!(lexical_normalize(Path::new("a/../b")), Path::new("b"));
        assert_eq!(lexical_normalize(Path::new("/a/../../b")), Path::new("/b"));
        assert_eq!(lexical_normalize(Path::new("./a/./b")), Path::new("a/b"));
    }

    #[test]
    fn arg_extractors_handle_integer_and_float() {
        let v = json!({ "n": 40.0, "b": "true", "s": "ok" });
        assert_eq!(usize_arg(&v, "n"), Some(40));
        assert_eq!(boolish_arg(&v, "b"), Some(true));
        assert_eq!(string_arg(&v, "s").as_deref(), Some("ok"));
    }
}
