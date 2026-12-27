import type { McpAggregateStatus, McpStatus } from "../types";

/**
 * MCP 工具名契约（后端 `mcp/registry.rs` 的 `resolve_mcp_tool`）：
 * canonical 名恒为 `mcp__<server>__<tool>`，内置工具名不会以该前缀开头，
 * 因此允许列表（内置与 MCP 共用同一数组）可按前缀区分两类工具。
 */
const MCP_TOOL_NAME_PREFIX = "mcp__";

export function isMcpToolName(name: string): boolean {
  return name.startsWith(MCP_TOOL_NAME_PREFIX);
}

/** 从允许列表中取出 MCP 工具名集合（内置工具名自然被排除）。 */
export function extractMcpToolNames(allowedTools: readonly string[]): Set<string> {
  return new Set(allowedTools.filter(isMcpToolName));
}

export function missingMcpTools(servers: McpStatus["servers"], selected: Set<string>): string[] {
  const missing = new Set(selected);
  for (const server of servers) {
    if (!server.enabled || server.state !== "healthy") continue;
    for (const tool of server.tools) missing.delete(tool.exposedName);
  }
  return [...missing];
}

/** 只展示当前分类选中的工具。服务器下线或移除工具后仍要指出未满足的配置。 */
export function trimMcpStatusToTools(
  status: McpStatus | null,
  names: Set<string>,
): (McpStatus & { unavailable: string[] }) | null {
  if (!status || names.size === 0) return null;

  const servers = status.servers
    .map((server) => ({
      ...server,
      tools: server.tools.filter((tool) => names.has(tool.exposedName)),
    }))
    .filter((server) => server.tools.length > 0)
    .map((server) => ({ ...server, toolCount: server.tools.length }));
  const unavailable = missingMcpTools(servers, names);

  const enabledServerCount = servers.filter((server) => server.enabled).length;
  const healthyServerCount = servers.filter((server) => server.state === "healthy").length;
  const aggregate: McpAggregateStatus = status.configError
    ? "invalid_config"
    : unavailable.length
      ? "degraded"
      : "healthy";

  return {
    ...status,
    aggregate,
    unavailable,
    serverCount: servers.length,
    enabledServerCount,
    healthyServerCount,
    servers,
  };
}
