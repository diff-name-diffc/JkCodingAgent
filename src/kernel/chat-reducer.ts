/**
 * 内核 `ThreadEvent` → 视图块的纯函数归并器（草稿块协议）。
 * 所有函数不可变：返回新 state，供 Zustand store 与 Vitest 直接驱动。
 */

import { userMessageContent } from "../lib/chat-images";
import type { KernelThreadEvent, KernelTokenUsage } from "../types/kernel";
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
  bump,
  replaceAt,
  turnIdOf,
} from "./chat-types";
import { applyToolEvent, applyUserInput, applySubagent, applyCompaction } from "./chat-activity";

/** 采样流中断重试提示的特征文案：命中时丢弃当前主智能体半截草稿。 */
export const RETRY_WARNING_MARKER = "采样流中断，准备第";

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

  // 同一流也可能复用 itemId，先认领活跃草稿，再对重复终稿判重。无 itemId 时按 FIFO。
  const index = findAgentDraftIndex(state.blocks, owner, itemId, state.streamId);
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
  if (
    itemId &&
    state.blocks.some(
      (b) =>
        b.type === "agent" &&
        b.streamId === state.streamId &&
        b.owner === owner &&
        b.itemId === itemId &&
        b.text === message,
    )
  )
    return state;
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

/** 关闭后的快照可能迟到或失败，不能让未收到终态的块一直显示「执行中」。 */
export function markKernelStreamEnded(
  state: KernelChatState,
  streamErrorCode: string | null = null,
): KernelChatState {
  const cancelled = streamErrorCode === "CANCELLED";
  return {
    ...state,
    running: false,
    streamErrorCode: cancelled ? null : streamErrorCode,
    pendingSteers: [],
    blocks: state.blocks.map((b) => {
      if (b.type === "agent" && b.streaming) return { ...b, streaming: false };
      if (b.type === "tool" && b.status === "running")
        return { ...b, status: cancelled ? "cancelled" : "unknown" };
      if (b.type === "subagent" && b.status === "running") return { ...b, status: "interrupted" };
      if (b.type === "userInput" && b.status === "pending")
        return { ...b, status: cancelled ? "cancelled" : "interrupted" };
      if (b.type === "compaction" && b.status === "running")
        return { ...b, status: "failed", message: cancelled ? "已取消" : "未收到压缩结果" };
      return b;
    }),
  };
}

export function beginKernelStream(state: KernelChatState): KernelChatState {
  return {
    ...state,
    streamId: state.streamId + 1,
    lastSequence: -1,
    streamHadEvents: false,
    running: true,
    pendingSteers: [],
    turnId: null,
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
        streamId: state.streamId,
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
  const kind = origin?.kind || "user";
  const requestId = origin?.requestId || undefined;
  const turnId = origin?.turnId || turnIdOf(state);
  const pendingSteers =
    kind === "steer" && requestId
      ? state.pendingSteers.filter((p) => p.origin?.requestId !== requestId)
      : state.pendingSteers;
  // 宿主提交图片时会在消息末追加路径，不能用变更前的正文判定是否为当前提交。
  const optimisticIndex =
    kind === "steer"
      ? -1
      : state.blocks.findIndex(
          (b) => b.type === "user" && b.optimistic && b.streamId === state.streamId,
        );
  const optimistic = state.blocks[optimisticIndex];
  const { text, images } = userMessageContent(
    state.threadId,
    str(data.message),
    optimistic?.type === "user" ? optimistic.images : undefined,
  );
  // 无 origin 时，正文和附图都相同才是重复消息。
  if (optimisticIndex < 0) {
    if (requestId) {
      const dup = state.blocks.some(
        (b) => b.type === "user" && b.requestId === requestId && (!turnId || b.turnId === turnId),
      );
      if (dup) return { ...state, pendingSteers };
    } else {
      const last = state.blocks[state.blocks.length - 1];
      if (
        last?.type === "user" &&
        last.streamId === state.streamId &&
        last.text === text &&
        last.images.length === images.length &&
        images.every((src, i) => src === last.images[i])
      ) {
        return { ...state, pendingSteers };
      }
    }
  }
  const block: KernelBlock = {
    type: "user",
    id: requestId ? `user:${turnId}:${requestId}` : `user:${state.streamId}:${state.localSeq + 1}`,
    turnId,
    text,
    images,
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
  // eventsDropped 的序号是最后一条被淘汰事件的序号，也要推进游标。
  if (ev.sequence <= rawState.lastSequence) {
    return rawState;
  }
  const state: KernelChatState = {
    ...rawState,
    lastSequence: ev.sequence,
    streamHadEvents: true,
    running: true,
    // 重新打开的空 Watch 保留「继续上轮」，收到新活动后才清理旧流错误。
    streamErrorCode: null,
    error: rawState.streamErrorCode ? null : rawState.error,
  };
  const data = ev.data;
  switch (ev.kind) {
    case "turnAccepted":
      return { ...state, running: true };
    case "turnStarted":
      return { ...state, turnId: str(data.turnId) || state.turnId };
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
        usageIncomplete: data.usageIncomplete === true,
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
        ...addNotice(
          state,
          "warning",
          `事件流丢失 ${num(data.count) ?? 0} 条事件，回合结束后将同步历史。`,
        ),
        needsReload: true,
      };
    case "turnFailed": {
      const cancelled = data.cancelled === true;
      const message = str(data.message);
      const next = markKernelStreamEnded(state, cancelled ? "CANCELLED" : null);
      if (cancelled) return addNotice(next, "info", "本轮已取消。");
      return { ...addNotice(next, "error", message), error: message || "回合失败" };
    }
    case "turnComplete":
    case "compactFinished":
      return markKernelStreamEnded(state);
    case "turnFinished":
      return markKernelStreamEnded({
        ...state,
        lastRun: {
          usage: (data.usage ?? null) as KernelTokenUsage | null,
          modelCalls: num(data.modelCalls),
          modelRequestAttempts: num(data.modelRequestAttempts),
        },
      });
    default:
      return state;
  }
}
