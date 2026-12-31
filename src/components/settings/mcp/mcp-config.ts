import type { McpConfig, McpServerConfig } from "../../../types";

/**
 * MCP 全局注册表编辑器的纯逻辑层（从 McpServersPage 抽离）。
 * 条目 ↔ 配置转换、行解析、命名递增、JSON 文本解析/序列化——全部无副作用，
 * 供页面组件与服务器卡片共享，并独立单测。
 */

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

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
    if (drafts?.headers !== undefined) next.headers = parseHeaderLines(drafts.headers);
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

export function parseHeaderLines(raw: string): Record<string, string> {
  const map: Record<string, string> = Object.create(null);
  const lowerSeen = new Set<string>();
  for (const line of parseLines(raw)) {
    const match = /^([^:]+):\s*/.exec(line);
    const key = match?.[1]?.trim() ?? "";
    if (!match || !key || !HEADER_NAME_RE.test(key)) {
      throw new Error("请求头格式应为「Header: Value」，键名仅支持标准 HTTP 字段名字符");
    }
    const lower = key.toLowerCase();
    if (lowerSeen.has(lower)) throw new Error(`请求头重复（名称不区分大小写）：${key}`);
    let value = line.slice(match[0].length).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      if ((code < 32 && code !== 9) || code === 127) {
        throw new Error(`请求头「${key}」的值包含非法控制字符`);
      }
    }
    lowerSeen.add(lower);
    map[key] = value;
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

interface ParsedConfigText {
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

export interface McpImportOptions {
  /** 单服务器条目的目标名称（包装单条目或裸配置对象均生效）；多条目包装使用各自键名。 */
  name: string;
  existingNames: string[];
  overwrite?: boolean;
}

export interface McpImportResult {
  entries: McpEntry[] | null;
  error: string | null;
}

const SERVER_OBJECT_KEYS = new Set([
  "command",
  "url",
  "uri",
  "type",
  "transport",
  "socketPath",
  "socket_path",
]);
const WINDOWS_ABS_PATH_RE = /^[a-zA-Z]:[\\/]/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 从 mcpServers/servers 包装的单条目中提取默认名称，供名称输入框预填。 */
export function suggestMcpImportName(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isPlainObject(parsed)) return null;
    const map = parsed.mcpServers ?? parsed.servers;
    if (!isPlainObject(map)) return null;
    const keys = Object.keys(map);
    return keys.length === 1 ? keys[0].trim() || null : null;
  } catch {
    return null;
  }
}

function isHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function normalizeImportHeaders(raw: Record<string, string>): {
  headers: Record<string, string> | null;
  error: string | null;
} {
  const headers: Record<string, string> = Object.create(null);
  const lowerSeen = new Set<string>();
  for (const [rawKey, value] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (!key || !HEADER_NAME_RE.test(key)) {
      return { headers: null, error: `无效的请求头名称「${rawKey}」，仅支持标准 HTTP 字段名字符` };
    }
    const lower = key.toLowerCase();
    if (lowerSeen.has(lower)) {
      return { headers: null, error: `重复的请求头「${key}」（请求头名称不区分大小写）` };
    }
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      if ((code < 32 && code !== 9) || code === 127) {
        return { headers: null, error: `请求头「${key}」的值包含换行或非法控制字符` };
      }
    }
    lowerSeen.add(lower);
    headers[key] = value;
  }
  return { headers, error: null };
}

function normalizeImportServer(rawServer: unknown): {
  server: McpServerConfig | null;
  error: string | null;
} {
  if (!isPlainObject(rawServer)) {
    return { server: null, error: "服务器配置必须是一个 JSON 对象" };
  }
  const draft: Record<string, unknown> = { ...rawServer };
  for (const [alias, field] of [
    ["type", "transport"],
    ["uri", "url"],
    ["socket_path", "socketPath"],
    ["startup_timeout_seconds", "startupTimeoutSeconds"],
  ] as const) {
    if (alias in draft) {
      if (field in draft) return { server: null, error: `${field} 与别名 ${alias} 不能同时指定` };
      draft[field] = draft[alias];
      delete draft[alias];
    }
  }
  if ("disabled" in draft) {
    if (typeof draft.disabled !== "boolean")
      return { server: null, error: "disabled 字段必须是布尔值" };
    if (draft.enabled === undefined) draft.enabled = !draft.disabled;
    delete draft.disabled;
  }
  for (const key of ["command", "cwd", "transport", "url", "socketPath"]) {
    if (draft[key] != null && typeof draft[key] !== "string")
      return { server: null, error: `${key} 字段必须是字符串` };
  }
  if (draft.enabled != null && typeof draft.enabled !== "boolean")
    return { server: null, error: "enabled 字段必须是布尔值" };
  const timeout = draft.startupTimeoutSeconds;
  if (
    timeout != null &&
    (typeof timeout !== "number" || !Number.isSafeInteger(timeout) || timeout < 1)
  )
    return { server: null, error: "startupTimeoutSeconds 必须是大于 0 的整数（秒）" };
  const rawArgs = draft.args;
  if (
    rawArgs !== undefined &&
    (!Array.isArray(rawArgs) || rawArgs.some((v) => typeof v !== "string"))
  )
    return { server: null, error: "args 必须是字符串数组" };
  for (const key of ["env", "headers"]) {
    const value = draft[key];
    if (value === undefined) continue;
    if (!isPlainObject(value) || Object.values(value).some((v) => typeof v !== "string"))
      return { server: null, error: `${key} 必须是「字符串 → 字符串」的对象` };
  }

  const base: McpServerConfig = {
    enabled: (draft.enabled as boolean | undefined) ?? true,
    args: ((rawArgs as string[] | undefined) ?? []).map((arg) => arg),
    env: {},
    headers: {},
  };
  if (timeout != null) base.startupTimeoutSeconds = timeout as number;

  const kind = transportKind({
    ...base,
    transport: draft.transport as string | undefined,
    command: draft.command as string | undefined,
    url: draft.url as string | undefined,
    socketPath: draft.socketPath as string | undefined,
  });

  if (kind === "stdio") {
    const command = ((draft.command as string | undefined) ?? "").trim();
    if (!command) return { server: null, error: "stdio 配置缺少非空的 command 启动命令" };
    const rawCwd = ((draft.cwd as string | undefined) ?? "").trim();
    if (rawCwd && !rawCwd.startsWith("/") && !WINDOWS_ABS_PATH_RE.test(rawCwd)) {
      return {
        server: null,
        error: "全局 MCP 的 cwd 必须是绝对路径；建议留空以使用会话工作目录",
      };
    }
    const rawEnv = (draft.env as Record<string, string> | undefined) ?? {};
    const env: Record<string, string> = Object.create(null);
    for (const [k, v] of Object.entries(rawEnv)) {
      const key = k.trim();
      if (!key) return { server: null, error: "env 环境变量名不能为空" };
      env[key] = v;
    }
    return {
      server: {
        ...base,
        transport: "stdio",
        command,
        args: [...base.args],
        env,
        ...(rawCwd ? { cwd: rawCwd } : {}),
      },
      error: null,
    };
  }

  if (kind === "streamable_http") {
    const rawUrl = ((draft.url as string | undefined) ?? "").trim();
    if (!isHttpUrl(rawUrl)) {
      return { server: null, error: "HTTP 配置需要有效的 http:// 或 https:// url 地址" };
    }
    const headerResult = normalizeImportHeaders(
      (draft.headers as Record<string, string> | undefined) ?? {},
    );
    if (!headerResult.headers) {
      return { server: null, error: headerResult.error };
    }
    return {
      server: {
        ...base,
        transport: "streamable_http",
        url: rawUrl,
        headers: headerResult.headers,
      },
      error: null,
    };
  }

  const rawTransport = String(draft.transport ?? "").trim();
  if (rawTransport.toLowerCase() === "sse") {
    return {
      server: null,
      error: '内核暂不支持 SSE 传输，请改用 HTTP（type: "http"）或 stdio 配置',
    };
  }
  if (kind === "unix_socket_http") {
    return {
      server: null,
      error: "内核会话不支持 Unix socket 传输，请改用 http 或 stdio 配置",
    };
  }
  return {
    server: null,
    error: rawTransport
      ? `不支持的传输方式「${rawTransport}」，目前支持 stdio 和 http`
      : "无法推断传输方式：请提供 url（HTTP）或 command（stdio），或显式指定 type",
  };
}

/**
 * 解析单个（或 mcpServers 多个）MCP JSON 配置，并在加入列表前做完整静态检查：
 * JSON 语法、包装/裸对象结构、名称非空与重名、传输类型与必填项、HTTP/HTTPS URL、
 * cwd 绝对路径、超时正整数、HTTP header 名称/控制字符/大小写重复。
 */
export function parseMcpImport(text: string, options: McpImportOptions): McpImportResult {
  if (!text.trim()) return { entries: null, error: "请粘贴 MCP JSON 配置" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return {
      entries: null,
      error: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isPlainObject(parsed)) {
    return { entries: null, error: "配置顶层必须是一个 JSON 对象" };
  }

  let rawItems: Array<[string, unknown]>;
  if ("mcpServers" in parsed || "servers" in parsed) {
    if ("mcpServers" in parsed && "servers" in parsed) {
      return { entries: null, error: "mcpServers 与 servers 不能同时指定" };
    }
    const map = "mcpServers" in parsed ? parsed.mcpServers : parsed.servers;
    if (!isPlainObject(map)) {
      return { entries: null, error: "mcpServers 必须是一个 JSON 对象（服务器名 → 配置）" };
    }
    const entries = Object.entries(map);
    if (entries.length === 0) return { entries: null, error: "mcpServers 中没有任何服务器配置" };
    rawItems = entries;
  } else {
    const keys = Object.keys(parsed);
    const looksLikeServer = keys.some((key) => SERVER_OBJECT_KEYS.has(key));
    if (!looksLikeServer) {
      return {
        entries: null,
        error:
          '未识别到 MCP 配置：请使用 {"mcpServers":{"名称":{...}}} 或单个含 url / command 的服务器对象',
      };
    }
    rawItems = [[options.name.trim(), parsed]];
  }

  const multiple = rawItems.length > 1;
  const existing = new Set(options.existingNames.map((name) => name.trim()));
  const batchNames = new Set<string>();
  const result: McpEntry[] = [];

  for (const [rawKey, rawServer] of rawItems) {
    const name = (multiple ? rawKey.trim() : options.name.trim() || rawKey.trim()) || "";
    if (!name) return { entries: null, error: "服务器名称不能为空，请填写或检查配置键名" };
    if (batchNames.has(name)) {
      return { entries: null, error: `配置中存在重复的服务器名称「${name}」` };
    }
    if (!options.overwrite && existing.has(name)) {
      return {
        entries: null,
        error: `已存在同名服务器「${name}」，请修改名称或开启「覆盖同名服务器」`,
      };
    }
    const normalized = normalizeImportServer(rawServer);
    if (!normalized.server) {
      return { entries: null, error: `服务器「${name}」：${normalized.error}` };
    }
    batchNames.add(name);
    result.push({ name, server: normalized.server });
  }

  return { entries: result, error: null };
}

/** 合并导入条目到现有列表，返回新列表以及被导入条目所在的下标（供展开定位）。 */
export function mergeImportedEntries(
  current: McpEntry[],
  incoming: McpEntry[],
  overwrite: boolean,
): { entries: McpEntry[]; importedIndices: number[] } {
  const next = [...current];
  for (const item of incoming) {
    const index = overwrite
      ? next.findIndex((entry) => entry.name.trim() === item.name.trim())
      : -1;
    if (index >= 0) next[index] = item;
    else next.push(item);
  }
  const importedNames = new Set(incoming.map((item) => item.name.trim()));
  const importedIndices = next
    .map((entry, index) => (importedNames.has(entry.name.trim()) ? index : -1))
    .filter((index) => index >= 0);
  return { entries: next, importedIndices };
}
