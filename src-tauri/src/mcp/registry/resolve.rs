//! 原始服务器/工具配置 → 运行时形态的解析。
//!
//! 只处理静态配置的形状校验与归一化（不发起连接）：
//! 传输类型推断与别名归一、字段完整性、cwd 作用域规则、工具规范名与去重。

use std::path::{Path, PathBuf};
use std::time::Duration;

use rmcp::model::Tool;

use crate::mcp::transport::build_header_map;
use crate::mcp::{McpServerConfig, ResolvedMcpServerConfig, ResolvedMcpTool, ResolvedMcpTransport};

const DEFAULT_MCP_STARTUP_TIMEOUT: Duration = Duration::from_secs(30);

/// 解析单个服务器配置。`cwd_base` 为相对 cwd 的解析基准：
/// 项目作用域传项目根；全局作用域传 `None`，相对 cwd 判为无效配置。
pub(crate) fn resolve_server_config(
    cwd_base: Option<&Path>,
    server_name: &str,
    config: McpServerConfig,
) -> Result<ResolvedMcpServerConfig, String> {
    let startup_timeout_seconds = config
        .startup_timeout_seconds
        .unwrap_or(DEFAULT_MCP_STARTUP_TIMEOUT.as_secs());
    if startup_timeout_seconds == 0 {
        return Err(format!(
            "MCP server '{server_name}' 的 startupTimeoutSeconds 必须大于 0"
        ));
    }
    let transport = resolve_transport_kind(&config)?;
    match transport.as_str() {
        "stdio" => {
            let command = config
                .command
                .filter(|cmd| !cmd.trim().is_empty())
                .ok_or_else(|| format!("MCP server '{server_name}' 缺少 command 字段"))?;
            let cwd = match config.cwd.as_deref() {
                Some(raw) => Some(resolve_cwd(cwd_base, server_name, raw)?),
                None => None,
            };
            Ok(ResolvedMcpServerConfig {
                transport_label: "stdio".to_string(),
                transport: ResolvedMcpTransport::Stdio {
                    command,
                    args: config.args,
                    env: config.env,
                    cwd,
                },
                startup_timeout: Duration::from_secs(startup_timeout_seconds),
            })
        }
        "streamable_http" => {
            let url = http_url(server_name, config.url)?;
            Ok(ResolvedMcpServerConfig {
                transport_label: "streamable_http".to_string(),
                transport: ResolvedMcpTransport::StreamableHttp {
                    url,
                    headers: build_header_map(&config.headers)?,
                },
                startup_timeout: Duration::from_secs(startup_timeout_seconds),
            })
        }
        "unix_socket_http" => {
            let socket_path = config
                .socket_path
                .filter(|path| !path.trim().is_empty())
                .ok_or_else(|| format!("MCP server '{server_name}' 缺少 socketPath 字段"))?;
            let url = http_url(server_name, config.url)?;
            Ok(ResolvedMcpServerConfig {
                transport_label: "unix_socket_http".to_string(),
                transport: ResolvedMcpTransport::UnixSocketHttp {
                    socket_path,
                    url,
                    headers: build_header_map(&config.headers)?,
                },
                startup_timeout: Duration::from_secs(startup_timeout_seconds),
            })
        }
        _ => Err(format!(
            "MCP server '{server_name}' 使用了不支持的 transport: {transport}"
        )),
    }
}

fn http_url(server_name: &str, value: Option<String>) -> Result<String, String> {
    let url = value.as_deref().unwrap_or_default().trim();
    if !reqwest::Url::parse(url)
        .is_ok_and(|v| matches!(v.scheme(), "http" | "https") && v.has_host())
    {
        return Err(format!(
            "MCP 服务器 {server_name} 需要有效的 HTTP 或 HTTPS 地址"
        ));
    }
    Ok(url.to_owned())
}

/// 解析服务器 `cwd`：绝对路径原样使用；相对路径仅项目作用域可解析
/// （挂在项目根下），全局作用域没有项目语境，大声失败要求绝对路径。
pub(super) fn resolve_cwd(
    cwd_base: Option<&Path>,
    server_name: &str,
    raw: &str,
) -> Result<PathBuf, String> {
    let candidate = PathBuf::from(raw);
    if candidate.is_absolute() {
        return Ok(candidate);
    }
    match cwd_base {
        Some(base) => Ok(base.join(candidate)),
        None => Err(format!(
            "全局 MCP server '{server_name}' 的 cwd 必须使用绝对路径（相对路径只在项目级 mcp.json 中可用）"
        )),
    }
}

pub(super) fn resolve_transport_kind(config: &McpServerConfig) -> Result<String, String> {
    if let Some(transport) = config
        .transport
        .as_ref()
        .map(|value| normalize_transport_name(value))
    {
        return Ok(transport);
    }

    if config.command.is_some() {
        return Ok("stdio".to_string());
    }
    if config.socket_path.is_some() {
        return Ok("unix_socket_http".to_string());
    }
    if config.url.is_some() {
        return Ok("streamable_http".to_string());
    }

    Err("无法推断 MCP transport；请显式配置 transport 字段".to_string())
}

pub(super) fn normalize_transport_name(value: &str) -> String {
    match value.trim().to_ascii_lowercase().as_str() {
        "stdio" => "stdio".to_string(),
        "http" | "streamable-http" | "streamable_http" | "streamablehttp" => {
            "streamable_http".to_string()
        }
        "unix_socket_http" | "unix-socket-http" | "unixsockethttp" => {
            "unix_socket_http".to_string()
        }
        other => other.to_string(),
    }
}

/// MCP 动态工具 canonical 名前缀：canonical 名形如 `mcp__{server}__{tool}`，
/// agent 侧装配工具面时据此前缀识别 MCP 工具，必须与此处同源。
pub(crate) const MCP_TOOL_NAME_PREFIX: &str = "mcp__";

pub(crate) fn tool_prefix(server_name: &str) -> String {
    format!(
        "{MCP_TOOL_NAME_PREFIX}{}__",
        sanitize_tool_name(server_name)
    )
}

pub(crate) fn resolve_mcp_tool(server_name: &str, tool: Tool) -> ResolvedMcpTool {
    // enabled_tools 要求原名。清洗工具名会丢失大小写、标点，并令不同工具共享授权。
    let original_name = tool.name.to_string();
    let canonical_name = format!("{}{original_name}", tool_prefix(server_name));

    ResolvedMcpTool {
        canonical_name,
        original_name,
        description: tool
            .description
            .as_ref()
            .map(|desc| desc.to_string())
            .unwrap_or_else(|| format!("MCP 工具（server={server_name}）")),
    }
}

pub(crate) fn sanitize_tool_name(raw: &str) -> String {
    let mut sanitized = String::with_capacity(raw.len());
    for character in raw.chars() {
        if character.is_ascii_alphanumeric() {
            sanitized.push(character.to_ascii_lowercase());
        } else {
            sanitized.push('_');
        }
    }
    let sanitized = sanitized.trim_matches('_');
    if sanitized.is_empty() {
        "tool".to_string()
    } else {
        sanitized.to_string()
    }
}
