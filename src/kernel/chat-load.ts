/**
 * `GetThreadPage` 历史回放（`TurnItem[]` → `KernelBlock[]`）与按模型步的分组渲染投影。
 * 渲染分组规则见 `step-projection.ts`；待处理的 `userInput`（`status === 'pending'`）置底浮动。
 */

import type { KernelThreadDetail, KernelTurnItem, KernelUserInputRequested } from "../types/kernel";
import { projectKernelRenderEntries, type KernelRenderEntry } from "./step-projection";
import {
  MAIN_OWNER,
  toolBlockId,
  toolResultStatus,
  uniqueBlockId,
  userInputBlockPending,
  type KernelBlock,
  type KernelChatState,
  type UserInputBlock,
} from "./chat-types";

/**
 * 将 `GetThreadResponse.turns` 投影为视图块列表。
 * 保留实时流期间缓存的 `toolCallBegin` 参数（历史页不一定回放全部原始入参）。
 */
export function loadKernelTurnItems(
  state: KernelChatState,
  turns: KernelTurnItem[],
): KernelChatState {
  const cachedArgs = new Map<string, string>();
  const cachedRequestedAt = new Map<string, number>();
  const cachedImages = new Map<string, string[]>();
  for (const block of state.blocks) {
    if (block.type === "tool" && block.arguments) {
      cachedArgs.set(toolBlockId(block.turnId, block.subagentId, block.callId), block.arguments);
    } else if (block.type === "userInput") {
      cachedRequestedAt.set(`${block.turnId}:${block.callId}`, block.requestedAtMs);
    } else if (block.type === "user" && block.requestId && block.images.length) {
      cachedImages.set(`${block.turnId}:${block.requestId}`, block.images);
    }
  }

  const blocks: KernelBlock[] = [];
  let seq = state.localSeq;
  let lastTurnId = null;

  for (const item of turns) {
    if (item.turnId) lastTurnId = item.turnId;
    if (item.userMessage) {
      const texts: string[] = [];
      const images: string[] = [];
      for (const part of item.userMessage.content) {
        if (part.inputText) texts.push(part.inputText);
        if (part.outputText) texts.push(part.outputText);
        if (part.inputImageUrl) images.push(part.inputImageUrl);
      }
      const origin = item.userMessage.origin;
      const turnId = origin?.turnId || item.turnId;
      const cached = origin?.requestId && cachedImages.get(`${turnId}:${origin.requestId}`);
      blocks.push({
        type: "user",
        id: item.id || `user:${++seq}`,
        turnId,
        text: texts.join("\n"),
        images: images.length || !cached ? images : cached,
        originKind: origin?.kind || "user",
        requestId: origin?.requestId || undefined,
      });
    } else if (item.agentMessage) {
      const owner = item.agentMessage.subagentId || MAIN_OWNER;
      blocks.push({
        type: "agent",
        id: `${owner}:${item.id || ++seq}`,
        turnId: item.turnId,
        subagentId: item.agentMessage.subagentId ?? undefined,
        owner,
        itemId: item.id || null,
        text: item.agentMessage.text,
        streaming: false,
        streamId: state.streamId,
      });
    } else if (item.reasoning) {
      const summary = item.reasoning.summary.filter((s) => s.trim() !== "");
      if (summary.length > 0) {
        blocks.push({
          type: "reasoning",
          id: `reasoning:${item.id || ++seq}`,
          turnId: item.turnId,
          summary,
        });
      }
    } else if (item.commandExecution || item.functionCallOutput) {
      const cmd = item.commandExecution;
      const fc = item.functionCallOutput;
      if (fc?.name === "request_user_input") continue;
      const callId = (cmd ?? fc)?.callId || item.id;
      const subagentId = (cmd ?? fc)?.subagentId || undefined;
      const id = toolBlockId(item.turnId, subagentId, callId);
      blocks.push({
        type: "tool",
        id,
        turnId: item.turnId,
        subagentId,
        callId,
        name: fc?.name ?? "shell",
        arguments: cachedArgs.get(id) ?? (cmd ? JSON.stringify({ command: cmd.command }) : ""),
        output: fc?.output ?? cmd?.aggregatedOutput ?? null,
        // 交互进程仍存活不代表本次工具调用仍在等待结果。
        status:
          cmd?.status === "running"
            ? "interactive"
            : toolResultStatus(
                cmd?.status ?? fc?.status,
                cmd?.exitCode != null ? cmd.exitCode === 0 : fc?.success,
              ),
        durationMs: fc?.durationMs ?? null,
        attachments: fc?.attachments ?? [],
      });
    } else if (item.subagent) {
      const s = item.subagent;
      blocks.push({
        type: "subagent",
        id: `subagent:${s.subagentId}`,
        turnId: item.turnId,
        subagentId: s.subagentId,
        taskId: s.taskId,
        prompt: s.prompt,
        mcpTools: s.mcpTools ?? [],
        status: s.status,
        durationMs: s.durationMs,
        modelCalls: s.modelCalls,
        modelRequestAttempts: s.modelRequestAttempts,
        totalTokens: s.totalTokens,
        usageIncomplete: s.usageIncomplete,
        error: s.error,
      });
    } else if (item.userInput) {
      const u = item.userInput;
      blocks.push({
        type: "userInput",
        id: `userInput:${u.callId}`,
        turnId: item.turnId,
        callId: u.callId,
        question: u.question,
        options: u.options ?? [],
        timeoutMs: u.timeoutMs,
        kind: u.kind || "clarification",
        status: u.status || "pending",
        answer: u.answer,
        selectedOptionId: u.selectedOptionId,
        automatic: u.status === "timed_out",
        requestedAtMs: cachedRequestedAt.get(`${item.turnId}:${u.callId}`) ?? Date.now(),
      });
    } else if (item.contextCompaction) {
      blocks.push({
        type: "compaction",
        id: `compaction:${item.id || ++seq}`,
        turnId: item.turnId,
        status: "done",
        automatic: false,
      });
    } else if (item.turnSummary) {
      blocks.push({
        type: "turnSummary",
        id: `summary:${item.turnSummary.turnId || ++seq}`,
        turnId: item.turnSummary.turnId || item.turnId,
        status: item.turnSummary.status,
        failedToolCalls: item.turnSummary.failedToolCalls,
        message: item.turnSummary.message,
      });
    }
  }

  return {
    ...state,
    blocks: uniqueHistoryBlocks(blocks),
    turnId: lastTurnId,
    loaded: true,
    needsReload: false,
    localSeq: seq,
  };
}

/** 不同回合可能复用 itemId。只给新页的冲突块换键，已有滚动锚点保持不变。 */
function uniqueHistoryBlocks(page: KernelBlock[], retained: KernelBlock[] = []): KernelBlock[] {
  const ids = new Set(retained.map((block) => block.id));
  return page.map((block, index) => {
    if (!ids.has(block.id)) {
      ids.add(block.id);
      return block;
    }
    // 翻页或追加新回合时，同一条消息在页中的下标会改变，优先用 turnId 消除冲突。
    const scoped = block.turnId ? `${block.id}~${block.turnId}` : block.id;
    let id = scoped;
    let suffix = index;
    while (ids.has(id)) id = `${scoped}~${++suffix}`;
    ids.add(id);
    return { ...block, id };
  });
}

type HistoryPage = Pick<KernelThreadDetail, "turns" | "nextPageToken">;

/** 最新页按完整回合覆盖尾部，游标仍指向已展开范围之前。找不到交界时不能擅自拼接不连续的历史。 */
export function mergeLatestHistory(state: KernelChatState, page: HistoryPage): KernelChatState {
  const latest = loadKernelTurnItems(state, page.turns);
  const first = latest.blocks[0];
  const boundary =
    state.loaded && page.nextPageToken && first
      ? state.blocks.findIndex((block) =>
          first.turnId ? block.turnId === first.turnId : !block.turnId && block.id === first.id,
        )
      : -1;
  const older =
    boundary > 0
      ? state.blocks.slice(0, boundary).filter((b) => b.type !== "user" || !b.optimistic)
      : [];
  const nextPageToken = older.length ? state.nextPageToken : page.nextPageToken || null;
  const sameBoundary = nextPageToken !== null && nextPageToken === state.nextPageToken;
  // 已由本轮摘要独立展示的失败无需再次置底，流错误则需要保留「继续上轮」入口。
  const reported =
    state.error &&
    !state.streamErrorCode &&
    latest.blocks.some(
      (b) =>
        b.type === "turnSummary" &&
        b.turnId === state.turnId &&
        b.status === "failed" &&
        b.message === state.error,
    );
  return {
    ...latest,
    error: reported ? null : state.error,
    blocks: older.length ? [...older, ...uniqueHistoryBlocks(latest.blocks, older)] : latest.blocks,
    nextPageToken,
    hasPagedHistory: Boolean(page.nextPageToken),
    loadingHistory: sameBoundary && state.loadingHistory,
    historyError: sameBoundary ? state.historyError : null,
  };
}

/** 只向前追加历史，保持当前流、草稿、审批、列表锚点及丢帧恢复标记不变。 */
export function prependEarlierHistory(state: KernelChatState, page: HistoryPage): KernelChatState {
  const earlier = loadKernelTurnItems({ ...state, blocks: [], streamId: -1 }, page.turns);
  const turnIds = new Set(state.blocks.map((b) => b.turnId));
  const unscoped = new Set(state.blocks.filter((b) => !b.turnId).map((b) => b.id));
  const blocks = reconcilePendingUserInput(earlier, null).blocks.filter((block) =>
    block.turnId ? !turnIds.has(block.turnId) : !unscoped.has(block.id),
  );
  return {
    ...state,
    blocks: [...uniqueHistoryBlocks(blocks, state.blocks), ...state.blocks],
    localSeq: earlier.localSeq,
    nextPageToken: page.nextPageToken || null,
    loadingHistory: false,
    historyError: null,
  };
}

/** 将 `GetPendingUserInput` 返回的对账到块列表中（无待处理时不再保留陈旧 pending）。 */
export function reconcilePendingUserInput(
  state: KernelChatState,
  pending: KernelUserInputRequested | null,
): KernelChatState {
  if (!pending && !state.blocks.some(userInputBlockPending)) return state;
  const blocks: KernelBlock[] = state.blocks.map((b) =>
    userInputBlockPending(b) ? { ...b, status: "cancelled" } : b,
  );
  if (pending) {
    const index = state.blocks.findIndex(
      (b) =>
        userInputBlockPending(b) &&
        b.callId === pending.callId &&
        b.turnId === (state.turnId ?? ""),
    );
    const prev = state.blocks[index];
    const next: UserInputBlock = {
      type: "userInput",
      id: prev?.id ?? uniqueBlockId(state, `userInput:${pending.callId}`),
      turnId: state.turnId ?? "",
      callId: pending.callId,
      question: pending.question,
      options: pending.options,
      // GetPendingUserInput 返回剩余毫秒数，基准必须使用本次对账时间。
      timeoutMs: pending.timeoutMs,
      requestedAtMs: Date.now(),
      kind: pending.kind || "clarification",
      status: "pending",
      answer: null,
      selectedOptionId: null,
      automatic: false,
    };
    if (index >= 0) blocks[index] = next;
    else blocks.push(next);
  }
  return { ...state, blocks };
}

export type { KernelRenderEntry, KernelStep } from "./step-projection";

/**
 * 按模型步投影渲染项（`think → 工具活动 → 草稿正文`，think/工具默认折叠；
 * 最终结论出现时折叠全部过程并外置结论正文；pending `userInput` 置底）。
 */
export function groupKernelRenderEntries(
  blocks: KernelBlock[],
  running = false,
): KernelRenderEntry[] {
  return projectKernelRenderEntries(blocks, running);
}
