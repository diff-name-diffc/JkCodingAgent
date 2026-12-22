/**
 * 内核 `ThreadEvent` → 视图块的纯函数归并器（草稿块协议）。
 * 所有函数不可变：返回新 state，供 Zustand store 与 Vitest 直接驱动。
 */

import type { KernelThreadEvent, KernelMediaAttachment } from "../types/kernel";
import {
  MAIN_OWNER,
  num,
  optStr,
  ownerOf,
  str,
  uniqueBlockId,
  type AgentBlock,
  type KernelBlock,
  type KernelChatState,
  type ToolBlock,
  type UserInputBlock,
} from "./chat-types";

/** 采样流中断重试提示的特征文案：命中时丢弃当前主智能体半截草稿。 */
export const RETRY_WARNING_MARKER = "采样流中断，准备第";

function bump(state: KernelChatState): KernelChatState {
  return { ...state, localSeq: state.localSeq + 1 };
}

function replaceAt(blocks: KernelBlock[], index: number, block: KernelBlock): KernelBlock[] {
  const next = blocks.slice();
  next[index] = block;
  return next;
}

function turnIdOf(state: KernelChatState): string {
  return state.turnId ?? "";
}

function findAgentDraftIndex(
  blocks: KernelBlock[],
  owner: string,
  itemId: string | null,
  streamId: number,
): number {
  return blocks.findIndex(
    (block) =>
      block.type === "agent" &&
      block.streaming &&
      block.streamId === streamId &&
      block.owner === owner &&
      (itemId === null || block.itemId === itemId),
  );
}

function applyAgentDelta(state: KernelChatState, data: Record<string, unknown>): KernelChatState {
  const delta = str(data.delta);
  if (!delta) return state;
  const subagentId = optStr(data.subagentId);
  const owner = ownerOf(subagentId);
  const itemId = optStr(data.itemId) ?? null;
  const index = findAgentDraftIndex(state.blocks, owner, itemId, state.streamId);
  if (index >= 0) {
    const draft = state.blocks[index] as AgentBlock;
    return {
      ...state,
      blocks: replaceAt(state.blocks, index, { ...draft, text: draft.text + delta }),
    };
  }
  const base = `${owner}:${itemId ?? `s${state.streamId}`}`;
  const draft: AgentBlock = {
    type: "agent",
    id: uniqueBlockId(state, base),
    turnId: turnIdOf(state),
    subagentId,
    owner,
    itemId,
    text: delta,
    streaming: true,
    streamId: state.streamId,
  };
  return bump({ ...state, blocks: [...state.blocks, draft] });
}

function applyAgentMessage(state: KernelChatState, data: Record<string, unknown>): KernelChatState {
  const message = str(data.message);
  const subagentId = optStr(data.subagentId);
  const owner = ownerOf(subagentId);
  const itemId = optStr(data.itemId) ?? null;

  // 精确认领：仅认领同 (owner, itemId) 且属于本流/仍在流式中的草稿，
  // 绝不覆盖历史回合里（网关复用 itemId 时）已定稿的块。
  let index: number;
  if (itemId !== null) {
    index = state.blocks.findIndex(
      (block) =>
        block.type === "agent" &&
        block.owner === owner &&
        block.itemId === itemId &&
        (block.streamId === state.streamId || block.streaming),
    );
    // 已定稿的同槽位块（来自 GetThread 回放或重复广播）不得再次追加。
    if (index >= 0 && !(state.blocks[index] as AgentBlock).streaming) {
      const existing = state.blocks[index] as AgentBlock;
      if (existing.streamId !== state.streamId || existing.text === message) return state;
      index = -1;
    }
  } else {
    // 无 itemId：按 FIFO 认领同 (streamId, owner) 最早的草稿。
    index = findAgentDraftIndex(state.blocks, owner, null, state.streamId);
    if (index < 0) {
      index = state.blocks.findIndex(
        (block) =>
          block.type === "agent" &&
          block.streaming &&
          block.streamId === state.streamId &&
          block.owner === owner,
      );
    }
  }

  if (index >= 0) {
    const draft = state.blocks[index] as AgentBlock;
    const finalized: AgentBlock = {
      ...draft,
      itemId: itemId ?? draft.itemId,
      text: message,
      streaming: false,
    };
    return { ...state, blocks: replaceAt(state.blocks, index, finalized) };
  }
  if (!message) return state;
  const base = `${owner}:${itemId ?? `m${state.localSeq + 1}`}`;
  const block: AgentBlock = {
    type: "agent",
    id: uniqueBlockId(state, base),
    turnId: turnIdOf(state),
    subagentId,
    owner,
    itemId,
    text: message,
    streaming: false,
    streamId: state.streamId,
  };
  return bump({ ...state, blocks: [...state.blocks, block] });
}

function applyReasoning(state: KernelChatState, data: Record<string, unknown>): KernelChatState {
  const summary = Array.isArray(data.summary)
    ? data.summary.filter((s): s is string => typeof s === "string" && s.trim() !== "")
    : [];
  if (summary.length === 0) return state;
  const subagentId = optStr(data.subagentId);
  const key = summary.join("\n");
  // 判重看实际落点（对齐参考工作台 chat.js:301-303）：插入时看锚点前一项，追加时看末项。
  let insertAt = state.blocks.length;
  if (!subagentId) {
    const draftIndex = state.blocks.findIndex(
      (b) =>
        b.type === "agent" &&
        b.streaming &&
        b.owner === MAIN_OWNER &&
        b.streamId === state.streamId,
    );
    if (draftIndex >= 0) insertAt = draftIndex;
  }
  const neighbor = insertAt > 0 ? state.blocks[insertAt - 1] : undefined;
  if (
    neighbor?.type === "reasoning" &&
    neighbor.subagentId === subagentId &&
    neighbor.summary.join("\n") === key
  ) {
    return state;
  }
  const block: KernelBlock = {
    type: "reasoning",
    id: uniqueBlockId(state, `reasoning:${optStr(data.itemId) ?? state.localSeq + 1}`),
    turnId: turnIdOf(state),
    subagentId,
    summary,
  };
  const blocks = [...state.blocks.slice(0, insertAt), block, ...state.blocks.slice(insertAt)];
  return bump({ ...state, blocks });
}

function upsertTool(
  state: KernelChatState,
  callId: string,
  subagentId: string | undefined,
  patch: (current: ToolBlock | null) => ToolBlock,
): KernelChatState {
  const owner = subagentId ?? undefined;
  const index = state.blocks.findIndex(
    (b) => b.type === "tool" && b.callId === callId && (b.subagentId ?? undefined) === owner,
  );
  if (index >= 0) {
    return {
      ...state,
      blocks: replaceAt(state.blocks, index, patch(state.blocks[index] as ToolBlock)),
    };
  }
  const fresh = patch(null);
  return bump({
    ...state,
    blocks: [...state.blocks, { ...fresh, subagentId: fresh.subagentId ?? subagentId }],
  });
}

function emptyTool(state: KernelChatState, callId: string, subagentId?: string): ToolBlock {
  return {
    type: "tool",
    id: `tool:${callId}`,
    turnId: turnIdOf(state),
    subagentId,
    callId,
    name: "",
    arguments: "",
    output: null,
    status: "running",
    durationMs: null,
    attachments: [],
  };
}

function parseAttachments(value: unknown): KernelMediaAttachment[] {
  return Array.isArray(value) ? (value as KernelMediaAttachment[]) : [];
}

const FAILED_STATUSES = new Set(["failed", "error", "cancelled", "denied", "rejected", "timeout"]);

function applyToolEvent(state: KernelChatState, ev: KernelThreadEvent): KernelChatState {
  const data = ev.data;
  const subagentId = optStr(data.subagentId);
  // FunctionCallArgumentsDelta.item_id 是模型条目 id（fc_*），与 ToolCall* 的 call_id（call_*）不同源；
  // 参数以 ToolCallBegin.arguments 为准，不为参数增量单独建工具块（避免无名常驻「执行中」幽灵行）。
  if (str(data.name) === "request_user_input") return state;
  switch (ev.kind) {
    case "toolCallDecision": {
      const callId = str(data.callId);
      if (!callId) return state;
      return upsertTool(state, callId, subagentId, (cur) => ({
        ...(cur ?? emptyTool(state, callId, subagentId)),
        name: str(data.name) || cur?.name || "",
        decision: str(data.decision),
        decisionSource: str(data.source),
      }));
    }
    case "toolCallBegin": {
      const callId = str(data.callId);
      if (!callId) return state;
      return upsertTool(state, callId, subagentId, (cur) => {
        const base = cur ?? emptyTool(state, callId, subagentId);
        const args = str(data.arguments);
        return {
          ...base,
          name: str(data.name) || base.name,
          // 完整参数以 Begin 为准；Begin 缺省时保留增量累积值。
          arguments: args || base.arguments,
          status: "running",
        };
      });
    }
    case "toolCallEnd": {
      const callId = str(data.callId);
      if (!callId) return state;
      const status = str(data.status);
      const failed = data.success === false || FAILED_STATUSES.has(status);
      return upsertTool(state, callId, subagentId, (cur) => {
        const base = cur ?? emptyTool(state, callId, subagentId);
        return {
          ...base,
          name: str(data.name) || base.name,
          output: str(data.output),
          status: failed ? "error" : "success",
          durationMs: num(data.durationMs) ?? base.durationMs,
          attachments: parseAttachments(data.attachments),
        };
      });
    }
    default:
      return state;
  }
}

function applyUserInput(state: KernelChatState, ev: KernelThreadEvent): KernelChatState {
  const data = ev.data;
  const callId = str(data.callId);
  if (!callId) return state;
  const index = state.blocks.findIndex((b) => b.type === "userInput" && b.callId === callId);
  if (ev.kind === "userInputRequested") {
    const block: UserInputBlock = {
      type: "userInput",
      id: `userInput:${callId}`,
      turnId: turnIdOf(state),
      callId,
      question: str(data.question),
      options: Array.isArray(data.options) ? (data.options as UserInputBlock["options"]) : [],
      timeoutMs: num(data.timeoutMs) ?? 0,
      kind: str(data.kind) || "clarification",
      status: "pending",
      answer: null,
      selectedOptionId: null,
      automatic: false,
      requestedAtMs: Date.now(),
    };
    if (index >= 0) {
      const prev = state.blocks[index] as UserInputBlock;
      return {
        ...state,
        blocks: replaceAt(state.blocks, index, { ...block, requestedAtMs: prev.requestedAtMs }),
      };
    }
    return bump({ ...state, blocks: [...state.blocks, block] });
  }
  if (index < 0) return state;
  const prev = state.blocks[index] as UserInputBlock;
  return {
    ...state,
    blocks: replaceAt(state.blocks, index, {
      ...prev,
      status: str(data.status) || "answered",
      answer: optStr(data.answer) ?? prev.answer,
      selectedOptionId: optStr(data.selectedOptionId) ?? prev.selectedOptionId,
      automatic: data.automatic === true,
    }),
  };
}

function applySubagent(state: KernelChatState, ev: KernelThreadEvent): KernelChatState {
  const data = ev.data;
  const subagentId = str(data.subagentId);
  if (!subagentId) return state;
  const index = state.blocks.findIndex((b) => b.type === "subagent" && b.subagentId === subagentId);
  const prev =
    index >= 0 ? (state.blocks[index] as Extract<KernelBlock, { type: "subagent" }>) : null;
  const base = prev ?? {
    type: "subagent" as const,
    id: `subagent:${subagentId}`,
    turnId: turnIdOf(state),
    subagentId,
    taskId: "",
    prompt: "",
    mcpTools: [] as string[],
    status: "running",
    durationMs: null,
    modelCalls: null,
    modelRequestAttempts: null,
    totalTokens: null,
    error: null,
  };
  const next =
    ev.kind === "subagentStarted"
      ? {
          ...base,
          taskId: str(data.taskId),
          prompt: str(data.prompt),
          mcpTools: Array.isArray(data.mcpTools) ? (data.mcpTools as string[]) : [],
          status: "running",
        }
      : {
          ...base,
          status: str(data.status) || "completed",
          durationMs: num(data.durationMs),
          modelCalls: num(data.modelCalls),
          modelRequestAttempts: num(data.modelRequestAttempts),
          totalTokens: num(data.totalTokens),
          error: optStr(data.error) ?? null,
        };
  return index >= 0
    ? { ...state, blocks: replaceAt(state.blocks, index, next) }
    : bump({ ...state, blocks: [...state.blocks, next] });
}

function applyCompaction(state: KernelChatState, ev: KernelThreadEvent): KernelChatState {
  const data = ev.data;
  const id = `compaction:${str(data.operationId) || state.localSeq + 1}`;
  const index = state.blocks.findIndex((b) => b.id === id);
  if (ev.kind === "contextCompactionStarted") {
    if (index >= 0) return state;
    return bump({
      ...state,
      blocks: [
        ...state.blocks,
        {
          type: "compaction",
          id,
          turnId: turnIdOf(state),
          status: "running",
          automatic: data.automatic === true,
        },
      ],
    });
  }
  if (index < 0) return state;
  const prev = state.blocks[index];
  if (prev.type !== "compaction") return state;
  if (ev.kind === "contextCompacted") {
    return { ...state, blocks: replaceAt(state.blocks, index, { ...prev, status: "done" }) };
  }
  if (ev.kind === "contextCompactionFailed") {
    return {
      ...state,
      blocks: replaceAt(state.blocks, index, {
        ...prev,
        status: "failed",
        message: str(data.message),
      }),
    };
  }
  return state;
}

function addNotice(
  state: KernelChatState,
  level: "info" | "warning" | "error",
  message: string,
): KernelChatState {
  if (!message) return state;
  return bump({
    ...state,
    blocks: [
      ...state.blocks,
      {
        type: "notice",
        id: `notice:${state.localSeq + 1}`,
        turnId: turnIdOf(state),
        level,
        message,
      },
    ],
  });
}

/** 结束所有仍在流式中的草稿（流关闭 / 回合收尾时，防止光标常驻）。 */
export function finalizeDrafts(state: KernelChatState): KernelChatState {
  if (!state.blocks.some((b) => b.type === "agent" && b.streaming)) return state;
  return {
    ...state,
    blocks: state.blocks.map((b) =>
      b.type === "agent" && b.streaming ? { ...b, streaming: false } : b,
    ),
  };
}

/** 事件流正常/异常关闭后的收尾。 */
export function markKernelStreamEnded(
  state: KernelChatState,
  streamErrorCode: string | null = null,
): KernelChatState {
  return { ...finalizeDrafts(state), running: false, streamErrorCode };
}

export function beginKernelStream(state: KernelChatState): KernelChatState {
  return {
    ...state,
    streamId: state.streamId + 1,
    lastSequence: -1,
    streamHadEvents: false,
    running: true,
    error: null,
    streamErrorCode: null,
  };
}

/**
 * 挂载 `WatchThread` 监听流（对齐 `rust-intro/ui/src/renderer.js`）：
 * 不提前把 `running` 置 true，避免空闲线程闪烁「运行中」；
 * 仅在真正收到第一条事件后才进入运行态。
 */
export function beginKernelWatchStream(state: KernelChatState): KernelChatState {
  return {
    ...state,
    streamId: state.streamId + 1,
    lastSequence: -1,
    streamHadEvents: false,
    streamErrorCode: null,
  };
}

export function addOptimisticUserMessage(
  state: KernelChatState,
  text: string,
  images: string[],
): KernelChatState {
  const seq = state.localSeq + 1;
  return {
    ...state,
    localSeq: seq,
    blocks: [
      ...state.blocks,
      {
        type: "user",
        id: `local:${seq}`,
        turnId: "",
        text,
        images,
        originKind: "user",
        optimistic: true,
      },
    ],
  };
}

function applyUserMessage(state: KernelChatState, data: Record<string, unknown>): KernelChatState {
  const origin = (data.origin ?? null) as {
    kind?: string;
    requestId?: string;
    turnId?: string;
  } | null;
  const text = str(data.message);
  const kind = origin?.kind || "user";
  const requestId = origin?.requestId || undefined;
  const turnId = origin?.turnId || turnIdOf(state);
  const pendingSteers =
    kind === "steer" && requestId
      ? state.pendingSteers.filter((p) => p.origin?.requestId !== requestId)
      : state.pendingSteers;
  const optimisticIndex = state.blocks.findIndex(
    (b) => b.type === "user" && b.optimistic && b.text === text,
  );
  // 若同流内已有相同 origin 或末尾已有相同无 origin 用户消息，跳过重复追加（对齐 chat.js:226-238）。
  if (optimisticIndex < 0) {
    if (requestId) {
      const dup = state.blocks.some(
        (b) => b.type === "user" && b.requestId === requestId && (!turnId || b.turnId === turnId),
      );
      if (dup) return { ...state, pendingSteers };
    } else {
      const last = state.blocks[state.blocks.length - 1];
      if (last?.type === "user" && last.streamId === state.streamId && last.text === text) {
        return { ...state, pendingSteers };
      }
    }
  }
  const block: KernelBlock = {
    type: "user",
    id: requestId ? `user:${turnId}:${requestId}` : `user:${state.streamId}:${state.localSeq + 1}`,
    turnId,
    text,
    images:
      optimisticIndex >= 0 ? (state.blocks[optimisticIndex] as { images: string[] }).images : [],
    originKind: kind,
    requestId,
    streamId: state.streamId,
  };
  if (optimisticIndex >= 0) {
    return { ...state, pendingSteers, blocks: replaceAt(state.blocks, optimisticIndex, block) };
  }
  return bump({ ...state, pendingSteers, blocks: [...state.blocks, block] });
}

export function applyKernelThreadEvent(
  rawState: KernelChatState,
  ev: KernelThreadEvent,
): KernelChatState {
  // 同一条流内严格按 sequence 去重（忽略重复回放帧）；eventsDropped 不受序号门控。
  if (ev.kind !== "eventsDropped" && ev.sequence <= rawState.lastSequence) {
    return rawState;
  }
  const state: KernelChatState = {
    ...rawState,
    lastSequence: ev.kind !== "eventsDropped" ? ev.sequence : rawState.lastSequence,
    streamHadEvents: true,
    running:
      ev.kind === "turnComplete" ||
      ev.kind === "turnFinished" ||
      ev.kind === "turnFailed" ||
      ev.kind === "compactFinished"
        ? false
        : true,
  };
  const data = ev.data;
  switch (ev.kind) {
    case "turnAccepted":
      return { ...state, running: true };
    case "turnStarted":
      return { ...state, running: true, turnId: str(data.turnId) || state.turnId, error: null };
    case "userMessage":
      return applyUserMessage(state, data);
    case "agentMessageDelta":
      return applyAgentDelta(state, data);
    case "agentMessage":
      return applyAgentMessage(state, data);
    case "reasoning":
      return applyReasoning(state, data);
    case "functionCallArgumentsDelta":
      return state;
    case "toolCallDecision":
    case "toolCallBegin":
    case "toolCallEnd":
      return applyToolEvent(state, ev);
    case "userInputRequested":
    case "userInputResolved":
      return applyUserInput(state, ev);
    case "subagentStarted":
    case "subagentCompleted":
      return applySubagent(state, ev);
    case "contextCompactionStarted":
    case "contextCompacted":
    case "contextCompactionFailed":
      return applyCompaction(state, ev);
    case "tokenCount":
      return {
        ...state,
        totalTokens: num(data.totalTokens) ?? state.totalTokens,
        activeContextTokens: num(data.activeContextTokens) ?? state.activeContextTokens,
      };
    case "warning": {
      const message = str(data.message);
      if (message.includes(RETRY_WARNING_MARKER)) {
        // 采样重试：丢弃被中断的半截主智能体草稿，避免遗留重复气泡。
        const blocks = state.blocks.filter(
          (b) =>
            !(
              b.type === "agent" &&
              b.streaming &&
              b.owner === MAIN_OWNER &&
              b.streamId === state.streamId
            ),
        );
        return addNotice({ ...state, blocks }, "warning", message);
      }
      return addNotice(state, "warning", message);
    }
    case "error":
      return addNotice(state, "error", str(data.message));
    case "eventsDropped":
      return {
        ...addNotice(state, "warning", `事件流丢失 ${num(data.count) ?? 0} 条事件，已重新同步。`),
        needsReload: true,
      };
    case "turnFailed": {
      const cancelled = data.cancelled === true;
      const message = str(data.message);
      const next = finalizeDrafts({ ...state, running: false });
      if (cancelled) return addNotice(next, "info", "本轮已取消。");
      return { ...addNotice(next, "error", message), error: message || "回合失败" };
    }
    case "turnComplete":
      return finalizeDrafts({ ...state, running: false });
    case "turnFinished":
      return finalizeDrafts({
        ...state,
        running: false,
        lastRun: {
          usage: (data.usage ?? null) as KernelChatState["lastRun"] extends infer R
            ? R extends { usage: infer U }
              ? U
              : never
            : never,
          modelCalls: num(data.modelCalls),
          modelRequestAttempts: num(data.modelRequestAttempts),
        },
      });
    case "compactFinished":
      return { ...state, running: false };
    default:
      return state;
  }
}
