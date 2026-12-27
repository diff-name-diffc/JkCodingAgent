/**
 * tnbs-agent 内核协议前端契约（与 `src-tauri/src/kernel/types.rs` 及
 * `proto/tnbs/agent/v1/agent.proto` 一一对应）。字段命名遵循内核 camelCase 序列化。
 */

export type KernelThreadKind = "chat" | "project" | "architecture";

export interface KernelServerInfo {
  serverVersion: string;
  protocolVersion: string;
  capabilities: string[];
}

export interface KernelProcessStatus {
  running: boolean;
  pid: number | null;
  endpoint: string;
  executablePath: string;
  dataRoot: string;
  mcpHttpUrl: string;
  appId: string;
  instanceId: string;
  serverInfo: KernelServerInfo | null;
  lastError: string | null;
}

export interface KernelThreadSummary {
  threadId: string;
  createdAt: string;
  updatedAt: string;
  cwd: string;
  firstUserMessage: string | null;
  running: boolean;
  projectId: string | null;
  archived: boolean;
  compressed: boolean;
  kind: KernelThreadKind;
  categoryId: string;
  customTitle: string | null;
  title: string;
}

export interface KernelThreadListPage {
  threads: KernelThreadSummary[];
  nextPageToken: string;
  archived: boolean | null;
}

export interface KernelInputOrigin {
  turnId: string;
  requestId: string;
  /** `"user"` | `"steer"` | ... */
  kind: string;
}

export interface KernelThreadInput {
  origin: KernelInputOrigin | null;
  /** `"pending"` | `"accepted"` | `"cancelled"` | ... */
  status: string;
  text: string;
}

export interface KernelThreadInputs {
  turnId: string;
  accepting: boolean;
  inputs: KernelThreadInput[];
}

export interface KernelUserInputOption {
  id: string;
  label: string;
  description: string | null;
  recommended: boolean;
}

export type KernelUserInputKind = "clarification" | "approval";

export interface KernelUserInputRequested {
  callId: string;
  question: string;
  options: KernelUserInputOption[];
  timeoutMs: number;
  kind: KernelUserInputKind | string;
}

export interface KernelMediaAttachment {
  id: string;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  name: string;
  description: string;
}

export interface KernelTokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
  usageIncomplete?: boolean;
}

export interface KernelContextReport {
  activeContextTokens: number;
  measured: boolean;
  contextWindowTokens: number | null;
  autoCompactTokenLimit: number | null;
  autoCompactionExhausted: boolean;
}

export interface KernelContentItem {
  inputText?: string;
  outputText?: string;
  inputImageUrl?: string;
}

export interface KernelTurnItem {
  id: string;
  turnId: string;
  timestamp: string | null;
  userMessage?: { content: KernelContentItem[]; origin: KernelInputOrigin | null };
  agentMessage?: { text: string; subagentId: string | null };
  reasoning?: { summary: string[] };
  commandExecution?: {
    callId: string;
    command: string;
    aggregatedOutput: string | null;
    exitCode: number | null;
    status?: string | null;
    subagentId: string | null;
  };
  functionCallOutput?: {
    callId: string;
    name: string;
    output: string;
    success: boolean | null;
    status: string | null;
    durationMs: number | null;
    subagentId: string | null;
    attachments: KernelMediaAttachment[];
  };
  contextCompaction?: boolean;
  turnSummary?: {
    turnId: string;
    status: string;
    failedToolCalls: number;
    message?: string | null;
  };
  subagent?: {
    subagentId: string;
    taskId: string;
    prompt: string;
    mcpTools: string[];
    status: string;
    durationMs: number | null;
    modelCalls: number | null;
    totalTokens: number | null;
    usageIncomplete?: boolean;
    error: string | null;
    modelRequestAttempts: number | null;
  };
  userInput?: {
    callId: string;
    question: string;
    options: KernelUserInputOption[];
    timeoutMs: number;
    answer: string | null;
    selectedOptionId: string | null;
    status: string;
    kind: KernelUserInputKind | string;
  };
  reviewUpdated?: { summaryJson: string };
}

export interface KernelThreadOrigin {
  rootThreadId: string;
  createdAt: string;
  cwd: string;
  originator: string;
  agentVersion: string;
  forkedFrom: string | null;
  forkedFromOrdinalExclusive: number | null;
  projectId: string | null;
}

export interface KernelThreadDetail {
  threadId: string;
  origin: KernelThreadOrigin | null;
  recordCount: number;
  turns: KernelTurnItem[];
  nextPageToken: string | null;
  model: string;
  archived: boolean;
  compressed: boolean;
}

export interface KernelThreadEvent {
  sequence: number;
  threadId: string;
  eventId: string;
  timestamp: string;
  kind: string;
  // 载荷字段随 kind 变化，由 chat-reducer 按 kind 逐项收窄。
  data: Record<string, unknown>;
}

export type KernelStreamPacket =
  | { packet: "event"; payload: KernelThreadEvent }
  | { packet: "end" }
  | { packet: "streamError"; payload: { code: number; codeName: string; message: string } };

export interface KernelMcpToolInfo {
  name: string;
  description: string;
  inputSchemaJson: string;
}

export interface KernelMcpServerHealth {
  name: string;
  healthy: boolean;
  error: string;
  discoveredToolCount: number;
  tools: KernelMcpToolInfo[];
  skippedTools: { name: string; reason: string }[];
}
