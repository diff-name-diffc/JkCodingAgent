export interface Project {
  id: string;
  name: string;
  path: string;
  lastOpenedAt: number;
}

/** `project_delete` 命令返回值：被级联删除的会话 id，供前端清理内存 store 残留状态。 */
export interface ProjectDeleteResult {
  deletedSessionIds: string[];
}

/** `git_list_branches` 命令返回的分支条目（GitHistory / BranchBar / use-current-git-branch 同源）。 */
export interface GitBranchInfo {
  name: string;
  current: boolean;
  remote: string | null;
}

/** MCP 配置作用域：全局（所有聊天共享）或项目（全局 ∪ 项目 mcp.json）。 */
export type McpScopeKind = "global" | "project";

export type McpAggregateStatus = "not_configured" | "healthy" | "degraded" | "invalid_config";

export type McpServerState =
  "disabled" | "healthy" | "invalid_config" | "spawn_failed" | "connection_failed";

export interface McpToolStatus {
  name: string;
  exposedName: string;
  description: string;
}

export interface McpServerStatus {
  name: string;
  transport: string;
  enabled: boolean;
  state: McpServerState;
  summary: string;
  error?: string;
  toolCount: number;
  tools: McpToolStatus[];
}

export interface McpStatus {
  scope: McpScopeKind;
  /** 项目作用域为项目根路径；全局作用域无。 */
  projectPath?: string;
  /** 项目作用域为项目级 mcp.json 路径；全局配置存于应用数据库，无。 */
  configPath?: string;
  aggregate: McpAggregateStatus;
  checkedAt: number;
  serverCount: number;
  enabledServerCount: number;
  healthyServerCount: number;
  servers: McpServerStatus[];
  configError?: string;
}

/** MCP 服务器配置（全局注册表与项目级 mcp.json 共用同一形状）。 */
export interface McpServerConfig {
  enabled?: boolean;
  transport?: string;
  command?: string;
  args: string[];
  env: Record<string, string>;
  cwd?: string;
  url?: string;
  socketPath?: string;
  headers: Record<string, string>;
  startupTimeoutSeconds?: number;
}

export interface McpConfig {
  mcpServers: Record<string, McpServerConfig>;
}

export interface SshServerConfig {
  id: string;
  /** 显示名称（支持中文等任意字符），仅用于界面展示；留空时界面回退展示 id。 */
  name: string;
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  password: string;
  authMethod: "password" | "key";
  privateKeyPath: string;
  privateKeyPassphrase: string;
  description: string;
  tags: string[];
  reviewEnabled: boolean;
  defaultTimeoutSecs: number;
  maxOutputBytes: number;
}

export interface SshToolsConfig {
  servers: SshServerConfig[];
}

export interface SshAuditReview {
  allowed: boolean;
  reason: string;
  /** AI 审查未自动放行、经用户弹窗确认后放行（区别于审查直接通过；仅 true 时序列化）。 */
  userApproved?: boolean;
}

export interface SshAuditRecord {
  createdAt: string;
  workspacePath: string;
  workspaceId: string;
  sessionTitle: string;
  serverId: string;
  sessionId: string;
  command: string;
  exitCode?: number | null;
  stdout: string;
  stderr: string;
  durationMs?: number | null;
  truncated: boolean;
  interactiveBlocked?: boolean;
  /** 终止时尾部命中的交互提示符类别（只读诊断；null/缺省表示没有）。 */
  promptHint?: string | null;
  /** 是否以 sudo 提权执行（命令审查记录）。 */
  elevated?: boolean;
  error?: string | null;
  review?: SshAuditReview | null;
}

export interface SshAuditLog {
  records: SshAuditRecord[];
}

/** 运维备忘录载荷（`ssh_tool_get_memo` / `ssh_tool_save_memo` 的返回）。 */
export interface SshMemoPayload {
  /** 备忘录原文（Markdown）；空字符串表示尚无备忘录。 */
  content: string;
  /** 最近修改时间（RFC3339）；尚无备忘录时为 null。 */
  updatedAt: string | null;
}

export interface BrowserStatus {
  sessionId: string;
  state:
    | "booting"
    | "starting"
    | "downloading"
    | "launching"
    | "ready"
    | "busy"
    | "automating"
    | "stopping"
    | "page_closed"
    | "closed"
    | string;
  url?: string | null;
  message?: string | null;
}

export interface BrowserFrameEvent {
  sessionId: string;
  streamId: string;
  runId: string | null;
  toolCallId: string | null;
  sequence: number;
  capturedAt: number;
  url: string | null;
  data: string;
  width: number;
  height: number;
}

export interface BrowserPreviewErrorEvent {
  sessionId: string;
  streamId: string;
  toolCallId: string | null;
  message: string;
}

export interface BrowserLogEvent {
  sessionId: string;
  message: string;
}
