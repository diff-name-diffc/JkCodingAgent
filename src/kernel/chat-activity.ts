/** 工具、子智能体、审批与上下文压缩的生命周期事件。 */
import type { KernelThreadEvent, KernelMediaAttachment } from "../types/kernel";
import {
  bump,
  num,
  optStr,
  replaceAt,
  str,
  toolBlockId,
  toolResultStatus,
  turnIdOf,
  uniqueBlockId,
  type KernelBlock,
  type KernelChatState,
  type ToolBlock,
  type UserInputBlock,
} from "./chat-types";

function upsertTool(
  state: KernelChatState,
  callId: string,
  subagentId: string | undefined,
  patch: (current: ToolBlock | null) => ToolBlock,
): KernelChatState {
  const id = toolBlockId(turnIdOf(state), subagentId, callId);
  const index = state.blocks.findIndex((b) => b.type === "tool" && b.id === id);
  if (index >= 0) {
    return {
      ...state,
      blocks: replaceAt(state.blocks, index, patch(state.blocks[index] as ToolBlock)),
    };
  }
  return bump({ ...state, blocks: [...state.blocks, patch(null)] });
}

function emptyTool(state: KernelChatState, callId: string, subagentId?: string): ToolBlock {
  return {
    type: "tool",
    id: toolBlockId(turnIdOf(state), subagentId, callId),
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

export function applyToolEvent(state: KernelChatState, ev: KernelThreadEvent): KernelChatState {
  const data = ev.data;
  const subagentId = optStr(data.subagentId);
  const callId = str(data.callId);
  // FunctionCallArgumentsDelta.item_id 是模型条目 id（fc_*），与 ToolCall* 的 call_id（call_*）不同源；
  // 参数以 ToolCallBegin.arguments 为准，不为参数增量单独建工具块（避免无名常驻「执行中」幽灵行）。
  if (!callId || str(data.name) === "request_user_input") return state;
  switch (ev.kind) {
    case "toolCallDecision": {
      return upsertTool(state, callId, subagentId, (cur) => ({
        ...(cur ?? emptyTool(state, callId, subagentId)),
        name: str(data.name) || cur?.name || "",
        decision: str(data.decision),
        decisionSource: str(data.source),
      }));
    }
    case "toolCallBegin": {
      return upsertTool(state, callId, subagentId, (cur) => {
        const base = cur ?? emptyTool(state, callId, subagentId);
        const args = str(data.arguments);
        return {
          ...base,
          name: str(data.name) || base.name,
          arguments: args || base.arguments,
          status: "running",
        };
      });
    }
    case "toolCallEnd": {
      return upsertTool(state, callId, subagentId, (cur) => {
        const base = cur ?? emptyTool(state, callId, subagentId);
        return {
          ...base,
          name: str(data.name) || base.name,
          output: str(data.output),
          status: toolResultStatus(data.status, data.success),
          durationMs: num(data.durationMs) ?? base.durationMs,
          attachments: parseAttachments(data.attachments),
        };
      });
    }
    default:
      return state;
  }
}

export function applyUserInput(state: KernelChatState, ev: KernelThreadEvent): KernelChatState {
  const data = ev.data;
  const callId = str(data.callId);
  if (!callId) return state;
  const index = state.blocks.findIndex(
    (b) =>
      b.type === "userInput" &&
      b.callId === callId &&
      (b.turnId === turnIdOf(state) || b.status === "pending"),
  );
  if (ev.kind === "userInputRequested") {
    const block: UserInputBlock = {
      type: "userInput",
      id: uniqueBlockId(state, `userInput:${callId}`),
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
      // WatchThread 回放的是初始超时，不能覆盖 GetPendingUserInput 返回的剩余时间。
      if (prev.status !== "pending") return state;
      return {
        ...state,
        blocks: [...state.blocks.filter((_, i) => i !== index), { ...prev, turnId: block.turnId }],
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

export function applySubagent(state: KernelChatState, ev: KernelThreadEvent): KernelChatState {
  const data = ev.data;
  const subagentId = str(data.subagentId);
  if (!subagentId) return state;
  const index = state.blocks.findIndex(
    (b) => b.type === "subagent" && b.subagentId === subagentId && b.turnId === turnIdOf(state),
  );
  const prev =
    index >= 0 ? (state.blocks[index] as Extract<KernelBlock, { type: "subagent" }>) : null;
  const base = prev ?? {
    type: "subagent" as const,
    id: uniqueBlockId(state, `subagent:${subagentId}`),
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
          usageIncomplete: data.usageIncomplete === true,
          error: optStr(data.error) ?? null,
        };
  return index >= 0
    ? { ...state, blocks: replaceAt(state.blocks, index, next) }
    : bump({ ...state, blocks: [...state.blocks, next] });
}

export function applyCompaction(state: KernelChatState, ev: KernelThreadEvent): KernelChatState {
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
