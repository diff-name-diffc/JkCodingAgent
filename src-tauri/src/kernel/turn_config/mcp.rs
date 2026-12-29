use std::collections::{BTreeSet, HashMap};
use std::path::Path;

use crate::agent::tools_core::budget::BUILTIN_BUSINESS_MCP_TOOL_TIMEOUT_MS;
use crate::agent::tools_core::ToolSurfacePolicy;
use crate::kernel::proto::v1::{
    mcp_server::Transport, McpHttpTransport, McpServer, McpStdioTransport,
};
use crate::mcp::registry::resolve::{resolve_server_config, tool_prefix};
use crate::mcp::{McpRegistry, McpScope, McpServerConfig, ResolvedMcpTransport};

use super::BUILTIN_BUSINESS_MCP_NAME;

const EXTERNAL_MCP_TOOL_TIMEOUT_MS: u64 = 3_600_000;

pub(in crate::kernel) fn assemble_turn_mcp_servers(
    mcp_registry: &McpRegistry,
    (url, token): (&str, &str),
    kind: &str,
    thread_cwd: &Path,
    allowed_tools: Option<&[String]>,
) -> Result<Vec<McpServer>, String> {
    let mut servers = Vec::new();
    // 全局健康检查不绑定线程，检查完整目录。架构会话不挂载业务工具。
    let surface = if kind == "global" {
        Some(ToolSurfacePolicy::all())
    } else {
        ToolSurfacePolicy::for_selection(kind, allowed_tools.unwrap_or_default())
    };
    if let Some(surface) = surface {
        let filter = surface.to_mcp_filter();
        // 内核将空白名单解释为不限制，因此全禁用必须省略整个服务。
        if !filter.enabled_tools.is_empty() {
            if url.is_empty() || token.is_empty() {
                return Err("内置业务工具服务尚未就绪".into());
            }
            servers.push(McpServer {
                name: BUILTIN_BUSINESS_MCP_NAME.to_string(),
                transport: Some(Transport::Http(McpHttpTransport {
                    url: url.to_string(),
                    headers: HashMap::from([("authorization".into(), token.to_string())]),
                })),
                startup_timeout_ms: Some(10_000),
                tool_timeout_ms: Some(BUILTIN_BUSINESS_MCP_TOOL_TIMEOUT_MS),
                enabled_tools: filter.enabled_tools,
                disabled_tools: filter.disabled_tools,
            });
        }
    }
    let scope = if kind == "project" {
        McpScope::project(thread_cwd)?
    } else {
        McpScope::Global
    };
    let merged = mcp_registry.load_merged_mcp_config(&scope)?;
    let mut names = BTreeSet::from([BUILTIN_BUSINESS_MCP_NAME.to_owned()]);
    let mut matched = BTreeSet::new();
    for (raw_name, cfg) in merged.servers {
        if cfg.enabled == Some(false) {
            continue;
        }
        let mut enabled_tools = BTreeSet::new();
        if kind == "chat" {
            let prefix = tool_prefix(&raw_name);
            for selected in allowed_tools.unwrap_or_default() {
                let Some(original) = selected.strip_prefix(&prefix) else {
                    continue;
                };
                if original.trim().is_empty() {
                    return Err(format!("无效的 MCP 工具名：{selected}"));
                }
                if enabled_tools.insert(original.to_owned()) && !matched.insert(selected) {
                    return Err(format!(
                        "MCP 工具 {selected} 匹配多台服务器，请修改冲突的服务器名"
                    ));
                }
            }
            if enabled_tools.is_empty() {
                continue;
            }
        }
        let name = sanitize_mcp_server_name(&raw_name)
            .ok_or_else(|| format!("MCP 服务器名称无效：{raw_name}"))?;
        if !names.insert(name.clone()) {
            return Err(format!(
                "MCP 服务器 {raw_name} 的内核名称 {name} 重复或已保留"
            ));
        }
        if servers.len() >= 32 {
            return Err("本回合 MCP 服务器超过 32 台（含内置工具），请减少启用的服务器".into());
        }
        servers.push(external_server(
            &scope,
            thread_cwd,
            &raw_name,
            name,
            cfg,
            enabled_tools.into_iter().collect(),
        )?);
    }
    Ok(servers)
}

fn external_server(
    scope: &McpScope,
    thread_cwd: &Path,
    raw_name: &str,
    name: String,
    cfg: McpServerConfig,
    enabled_tools: Vec<String>,
) -> Result<McpServer, String> {
    let cwd_base = match scope {
        McpScope::Project(path) => Some(path.as_path()),
        McpScope::Global => None,
    };
    let resolved = resolve_server_config(cwd_base, raw_name, cfg)
        .map_err(|e| format!("MCP 服务器 {raw_name} 配置无效：{e}"))?;
    let transport = match resolved.transport {
        ResolvedMcpTransport::Stdio { command, args, env, cwd } => {
            if let Some(cwd) = cwd {
                let canonical = cwd.canonicalize().map_err(|e| format!("MCP 服务器 {raw_name} 的 cwd 无效：{e}"))?;
                if canonical != thread_cwd {
                    return Err(format!("内核要求 MCP 服务器 {raw_name} 的 cwd 与当前会话工作目录一致，请移除自定义 cwd"));
                }
            }
            Transport::Stdio(McpStdioTransport {
                command: command.trim().to_owned(), args, env: env.into_iter().collect(),
            })
        }
        ResolvedMcpTransport::StreamableHttp { url, headers } => {
            let headers = headers.into_iter().map(|(key, value)| {
                let value = value.to_str().map_err(|_| format!("MCP 服务器 {raw_name} 的请求头 {key} 无效"))?;
                Ok((key.to_string(), value.to_owned()))
            }).collect::<Result<_,String>>()?;
            Transport::Http(McpHttpTransport { url: url.trim().to_owned(), headers })
        }
        // 内核只支持 stdio / HTTP，不得绕过套接字将请求发往占位 URL。
        ResolvedMcpTransport::UnixSocketHttp { .. } => return Err(format!(
            "内核不支持 MCP 服务器 {raw_name} 的 Unix Socket 传输，请改用 HTTP 或 stdio 或停用该服务器"
        )),
    };
    Ok(McpServer {
        name,
        transport: Some(transport),
        startup_timeout_ms: Some(resolved.startup_timeout.as_secs().saturating_mul(1000)),
        // 外部第三方 MCP 工具不受宿主业务工具预算约束，保留较长容忍窗口。
        tool_timeout_ms: Some(EXTERNAL_MCP_TOOL_TIMEOUT_MS),
        enabled_tools,
        disabled_tools: Vec::new(),
    })
}

/// 满足 `agent.proto` `McpServer.name`：`1..=32` 个 `[A-Za-z0-9_-]`，不以 `_` 首尾、不含连续 `__`。
pub(super) fn sanitize_mcp_server_name(raw: &str) -> Option<String> {
    let mut out = String::new();
    let mut prev_underscore = false;
    for ch in raw.trim().chars() {
        if out.len() >= 32 {
            break;
        }
        let mapped = if ch.is_ascii_alphanumeric() || ch == '-' {
            prev_underscore = false;
            ch
        } else if ch == '_' {
            if prev_underscore || out.is_empty() {
                continue;
            }
            prev_underscore = true;
            '_'
        } else {
            prev_underscore = false;
            '-'
        };
        out.push(mapped);
    }
    let trimmed = out.trim_matches('_').to_string();
    (!trimmed.is_empty()).then_some(trimmed)
}
