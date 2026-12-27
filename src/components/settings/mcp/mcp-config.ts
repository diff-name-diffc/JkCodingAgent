import type { McpConfig, McpServerConfig } from "../../../types";

/**
 * MCP 全局注册表编辑器的纯逻辑层（从 McpServersPage 抽离）。
 * 条目 ↔ 配置转换、行解析、命名递增、JSON 文本解析/序列化——全部无副作用，
 * 供页面组件与服务器卡片共享，并独立单测。
 */

export type TransportKind = "stdio" | "streamable_http" | "unix_socket_http";

export const TRANSPORT_LABELS: Record<TransportKind, string> = {
  stdio: "本地进程（stdio）",
  streamable_http: "HTTP（streamable）",
  unix_socket_http: "Unix socket（HTTP）",
};

/** 与宿主 resolve_transport_kind 的别名、推断顺序一致。 */
export function transportKind(server: McpServerConfig): TransportKind | null {
  if (server.transport == null) {
    if (server.command != null) return "stdio";
    if (server.socketPath != null) return "unix_socket_http";
    return server.url != null ? "streamable_http" : "stdio";
  }
  const kind = server.transport.trim().toLowerCase().replace(/-/g, "_");
  if (["http", "streamable_http", "streamablehttp"].includes(kind)) return "streamable_http";
  if (["unix_socket_http", "unixsockethttp"].includes(kind)) return "unix_socket_http";
  return kind === "stdio" ? kind : null;
}

export interface McpEntry {
  name: string;
  server: McpServerConfig;
  // 保留输入中的空行、分隔符及光标，序列化时才解析。
  drafts?: Partial<Record<"args" | "env" | "headers", string>>;
}

export const EMPTY_SERVER: McpServerConfig = {
  enabled: true,
  transport: "stdio",
  command: "",
  args: [],
  env: {},
  headers: {},
};

/** 条目列表 ↔ mcpServers Record 的双向转换（保持插入顺序）。 */
export function toEntries(config: McpConfig): McpEntry[] {
  return Object.entries(config.mcpServers ?? {}).map(([name, server]) => ({
    name,
    server: {
      ...server,
      args: server.args ?? [],
      env: server.env ?? {},
      headers: server.headers ?? {},
    },
  }));
}

export function toConfig(entries: McpEntry[]): McpConfig {
  const mcpServers: Record<string, McpServerConfig> = Object.create(null);
  for (const { name, server, drafts } of entries) {
    const key = name.trim();
    if (!key) throw new Error("服务器名称不能为空");
    if (key in mcpServers) throw new Error(`服务器名称重复：${key}`);
    const next = { ...server };
    if (drafts?.args !== undefined) next.args = parseLines(drafts.args);
    if (drafts?.env !== undefined) next.env = parseKeyValueLines(drafts.env, /^([^=]+)=/);
    if (drafts?.headers !== undefined)
      next.headers = parseKeyValueLines(drafts.headers, /^([^:]+):\s*/);
    if (next.cwd?.trim() === "") delete next.cwd;
    mcpServers[key] = next;
  }
  return { mcpServers };
}

export function parseLines(raw: string): string[] {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function parseKeyValueLines(raw: string, separator: RegExp): Record<string, string> {
  const map: Record<string, string> = Object.create(null);
  for (const line of parseLines(raw)) {
    const match = separator.exec(line);
    const key = match?.[1]?.trim();
    if (!match || !key) throw new Error("环境变量或请求头格式不完整，请检查每行的键名和分隔符");
    if (key in map) throw new Error("环境变量或请求头中有重复的键");
    map[key] = line.slice(match[0].length).trim();
  }
  return map;
}

export function nextServerName(entries: McpEntry[]): string {
  let index = entries.length + 1;
  let name = `mcp-${index}`;
  const used = new Set(entries.map((entry) => entry.name));
  while (used.has(name)) {
    index += 1;
    name = `mcp-${index}`;
  }
  return name;
}

export type EditorMode = "form" | "json";

export interface ParsedConfigText {
  config: McpConfig | null;
  error: string | null;
}

// 校验表单要直接读取的字段，防止非法 JSON 草稿在切回表单时触发渲染异常。
function invalidServerField(server: Record<string, unknown>): string | null {
  for (const [alias, field] of Object.entries({
    type: "transport",
    uri: "url",
    socket_path: "socketPath",
    startup_timeout_seconds: "startupTimeoutSeconds",
  })) {
    if (!(alias in server)) continue;
    if (field in server) return `${field} 与 ${alias} 重复`;
    server[field] = server[alias];
    delete server[alias];
  }
  for (const key of ["command", "cwd", "transport", "url", "socketPath"]) {
    if (server[key] != null && typeof server[key] !== "string") return key;
  }
  if (server.enabled != null && typeof server.enabled !== "boolean") return "enabled";
  const timeout = server.startupTimeoutSeconds;
  if (
    timeout != null &&
    (typeof timeout !== "number" || !Number.isSafeInteger(timeout) || timeout < 0)
  )
    return "startupTimeoutSeconds";
  const { args } = server;
  if (args !== undefined && (!Array.isArray(args) || args.some((v) => typeof v !== "string")))
    return "args";
  for (const key of ["env", "headers"]) {
    const value = server[key];
    if (value === undefined) continue;
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.values(value).some((v) => typeof v !== "string")
    )
      return key;
  }
  return null;
}

export function parseConfigText(text: string): ParsedConfigText {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return {
      config: null,
      error: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { config: null, error: "配置顶层必须是一个 JSON 对象" };
  }
  const root = parsed as Record<string, unknown>;
  if (Object.keys(root).length && !("mcpServers" in root || "servers" in root)) {
    return { config: null, error: "未找到 mcpServers，请检查配置字段名" };
  }
  if ("mcpServers" in root && "servers" in root) {
    return { config: null, error: "mcpServers 与 servers 不能同时指定" };
  }
  const servers = "mcpServers" in root ? root.mcpServers : root.servers;
  if (
    servers !== undefined &&
    (typeof servers !== "object" || servers === null || Array.isArray(servers))
  ) {
    return { config: null, error: "mcpServers 必须是一个 JSON 对象（服务器名 → 服务器配置）" };
  }
  const keys = new Set<string>();
  for (const [name, server] of Object.entries((servers as Record<string, unknown>) ?? {})) {
    if (!name.trim() || keys.has(name.trim()))
      return { config: null, error: "服务器名称不能为空或重复" };
    keys.add(name.trim());
    if (typeof server !== "object" || server === null || Array.isArray(server)) {
      return { config: null, error: `服务器「${name}」的配置必须是一个 JSON 对象` };
    }
    const field = invalidServerField(server as Record<string, unknown>);
    if (field) return { config: null, error: `服务器「${name}」字段无效：${field}` };
  }
  return {
    config: { mcpServers: (servers as Record<string, McpServerConfig>) ?? {} },
    error: null,
  };
}

export function serializeConfig(config: McpConfig): string {
  return `${JSON.stringify(config, null, 2)}\n`;
}
