/**
 * 内核会话视图块模型（草稿块协议）。
 *
 * 内核草稿块协议要点：
 * - `agentMessageDelta` 以 `(owner, itemId)` 建立草稿槽位（streaming=true，Markdown 流式渲染 + 光标）；
 * - 终态 `agentMessage`（rollout 落盘之后才广播）认领草稿并升级为 Markdown；
 * - 同一回合内按模型步聚合：`think → 工具活动 → 草稿正文`（think 与工具默认折叠）；
 *   最终结论出现时折叠全部过程块并单独渲染最终结论正文。
 */

import type {
  KernelMediaAttachment,
  KernelThreadInput,
  KernelTokenUsage,
  KernelUserInputOption,
} from "../types/kernel";

/** 主智能体 owner 标识。子智能体块的 owner 为其 `subagentId`。 */
export const MAIN_OWNER = "main";

interface BlockBase {
  /** 视图内稳定唯一 id（React key / 展开态持久化键）。 */
  id: string;
  turnId: string;
  /** 子智能体拥有者；主智能体为 undefined。 */
  subagentId?: string;
}

export interface UserBlock extends BlockBase {
  type: "user";
  text: string;
  /** `chat-image://` 引用或 data URL。 */
  images: string[];
  /** 输入来源：`user` | `steer`。 */
  originKind: string;
  requestId?: string;
  /** 所属流序号（用于无 origin 时重放判重，对齐参考工作台 `chat.js`）。 */
  streamId?: number;
  /** 乐观占位，权威 userMessage 事件到达后被替换。 */
  optimistic?: boolean;
}

export interface AgentBlock extends BlockBase {
  type: "agent";
  owner: string;
  itemId: string | null;
  text: string;
  /** true = 流式草稿（节流 Markdown + 流式光标）；false = 已终态（完整 Markdown）。 */
  streaming: boolean;
  streamId: number;
}

export interface ReasoningBlock extends BlockBase {
  type: "reasoning";
  summary: string[];
}

export type ToolStatus = "running" | "interactive" | "success" | "error" | "cancelled" | "unknown";

/** 直播与回放共用内核状态口径。旧记录无结果字段，不能从输出推断执行成功。 */
export function toolResultStatus(status: unknown, success: unknown): ToolStatus {
  switch (status) {
    case "cancelled":
      return "cancelled";
    case "unrecorded":
      return "unknown";
    case "failure":
    case "failed":
    case "error":
    case "denied":
    case "aborted":
    case "rejected":
    case "timeout":
      return "error";
  }
  if (success === false) return "error";
  return success === true || status === "success" || status === "completed" ? "success" : "unknown";
}

/** 网关可能在不同回合或子智能体内复用 callId。 */
export function toolBlockId(
  turnId: string,
  subagentId: string | null | undefined,
  callId: string,
): string {
  return `tool:${JSON.stringify([turnId, subagentId || null, callId])}`;
}

export interface ToolBlock extends BlockBase {
  type: "tool";
  callId: string;
  name: string;
  /** 工具参数原文（JSON 字符串，取自 toolCallBegin）。 */
  arguments: string;
  output: string | null;
  status: ToolStatus;
  durationMs: number | null;
  attachments: KernelMediaAttachment[];
  /** 审批决策（toolCallDecision）。 */
  decision?: string;
  decisionSource?: string;
}

export interface SubagentBlock extends BlockBase {
  type: "subagent";
  subagentId: string;
  taskId: string;
  prompt: string;
  mcpTools: string[];
  status: string;
  durationMs: number | null;
  modelCalls: number | null;
  modelRequestAttempts: number | null;
  totalTokens: number | null;
  usageIncomplete?: boolean;
  error: string | null;
}

export interface UserInputBlock extends BlockBase {
  type: "userInput";
  callId: string;
  question: string;
  options: KernelUserInputOption[];
  timeoutMs: number;
  kind: string;
  /** `pending` | `answered` | `timeout` | `cancelled` | ... */
  status: string;
  answer: string | null;
  selectedOptionId: string | null;
  automatic: boolean;
  /** 请求到达的本地时间戳（毫秒），用于倒计时提示。 */
  requestedAtMs: number;
}

export interface NoticeBlock extends BlockBase {
  type: "notice";
  level: "info" | "warning" | "error";
  message: string;
}

export interface CompactionBlock extends BlockBase {
  type: "compaction";
  status: "running" | "done" | "failed";
  automatic: boolean;
  message?: string;
}

export interface TurnSummaryBlock extends BlockBase {
  type: "turnSummary";
  status: string;
  failedToolCalls: number;
  message?: string | null;
}

export type KernelBlock =
  | UserBlock
  | AgentBlock
  | ReasoningBlock
  | ToolBlock
  | SubagentBlock
  | UserInputBlock
  | NoticeBlock
  | CompactionBlock
  | TurnSummaryBlock;

export interface KernelRunUsage {
  usage: KernelTokenUsage | null;
  modelCalls: number | null;
  modelRequestAttempts: number | null;
}

export interface KernelChatState {
  threadId: string;
  blocks: KernelBlock[];
  /** 当前（或最近）回合 id。 */
  turnId: string | null;
  running: boolean;
  /** 每打开一条事件流自增；草稿认领以 streamId 为界，不跨流串台。 */
  streamId: number;
  /** 当前流已应用的最大事件序号（防止同一流内重放/重复推送）。 */
  lastSequence: number;
  /** 当前流是否真正收到过事件（用于区分空闲线程的 WatchThread 空流）。 */
  streamHadEvents: boolean;
  /** 最近一次回合的失败信息（取消不算失败）。 */
  error: string | null;
  /** 流异常中断的 gRPC 码名（可恢复时供「继续上轮」使用）。 */
  streamErrorCode: string | null;
  pendingSteers: KernelThreadInput[];
  activeContextTokens: number | null;
  totalTokens: number | null;
  usageIncomplete: boolean;
  lastRun: KernelRunUsage | null;
  /** 事件缓冲溢出（eventsDropped）：需要经 GetThreadPage 重新对账。 */
  needsReload: boolean;
  loaded: boolean;
  /** 当前已展开范围最早一页的游标，新增回合不会改变其边界。 */
  nextPageToken: string | null;
  /** 按最新页判断历史是否需要分页，翻至第一页也不复位。 */
  hasPagedHistory: boolean;
  loadingHistory: boolean;
  historyError: string | null;
  localSeq: number;
}

export function createKernelChatState(threadId: string): KernelChatState {
  return {
    threadId,
    blocks: [],
    turnId: null,
    running: false,
    streamId: 0,
    lastSequence: -1,
    streamHadEvents: false,
    error: null,
    streamErrorCode: null,
    pendingSteers: [],
    activeContextTokens: null,
    totalTokens: null,
    usageIncomplete: false,
    lastRun: null,
    needsReload: false,
    loaded: false,
    nextPageToken: null,
    hasPagedHistory: false,
    loadingHistory: false,
    historyError: null,
    localSeq: 0,
  };
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function optStr(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function ownerOf(subagentId: string | undefined): string {
  return subagentId ?? MAIN_OWNER;
}

/** 块在视图列表中的唯一 id：基础键冲突（跨回合复用 itemId）时追加序号。 */
export function uniqueBlockId(state: KernelChatState, base: string): string {
  if (!state.blocks.some((block) => block.id === base)) return base;
  const used = new Set(state.blocks.map((block) => block.id));
  let suffix = state.localSeq + 1;
  while (used.has(`${base}~${suffix}`)) suffix++;
  return `${base}~${suffix}`;
}

export function userInputBlockPending(block: KernelBlock): block is UserInputBlock {
  return block.type === "userInput" && block.status === "pending";
}

export function bump(state: KernelChatState): KernelChatState {
  return { ...state, localSeq: state.localSeq + 1 };
}

export function replaceAt(blocks: KernelBlock[], index: number, block: KernelBlock): KernelBlock[] {
  const next = blocks.slice();
  next[index] = block;
  return next;
}

export function turnIdOf(state: KernelChatState): string {
  return state.turnId ?? "";
}
