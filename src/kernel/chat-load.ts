/**
 * `GetThread` 历史回放（`TurnItem[]` → `KernelBlock[]`）与按模型步的分组渲染投影。
 * 渲染分组规则见 `step-projection.ts`；待处理的 `userInput`（`status === 'pending'`）置底浮动。
 */

import type { KernelTurnItem, KernelUserInputRequested } from "../types/kernel";
import { projectKernelRenderEntries, type KernelRenderEntry } from "./step-projection";
import {
  MAIN_OWNER,
  userInputBlockPending,
  type KernelBlock,
  type KernelChatState,
  type UserInputBlock,
} from "./chat-types";

const FAILED_STATUSES = new Set(["failed", "error", "cancelled", "denied", "rejected", "timeout"]);

/**
 * 将 `GetThreadResponse.turns` 投影为视图块列表。
 * 保留实时流期间缓存的 `toolCallBegin` 参数（`GetThread` 不一定回放全部原始入参）。
 */
export function loadKernelTurnItems(
  state: KernelChatState,
  turns: KernelTurnItem[],
): KernelChatState {
  const cachedArgs = new Map<string, string>();
  const cachedRequestedAt = new Map<string, number>();
  for (const block of state.blocks) {
    if (block.type === "tool" && block.arguments) {
      cachedArgs.set(block.callId, block.arguments);
    } else if (block.type === "userInput") {
      cachedRequestedAt.set(block.callId, block.requestedAtMs);
    }
  }

  const blocks: KernelBlock[] = [];
  let seq = state.localSeq;
  let lastTurnId = state.turnId;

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
      blocks.push({
        type: "user",
        id: item.id || `user:${++seq}`,
        turnId: item.turnId,
        text: texts.join("\n"),
        images,
        originKind: item.userMessage.origin?.kind || "user",
        requestId: item.userMessage.origin?.requestId || undefined,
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
    } else if (item.commandExecution) {
      const cmd = item.commandExecution;
      const failed = cmd.exitCode != null && cmd.exitCode !== 0;
      blocks.push({
        type: "tool",
        id: `tool:${cmd.callId || item.id}`,
        turnId: item.turnId,
        subagentId: cmd.subagentId ?? undefined,
        callId: cmd.callId || item.id,
        name: "shell",
        arguments: cachedArgs.get(cmd.callId) ?? JSON.stringify({ command: cmd.command }),
        output: cmd.aggregatedOutput,
        status: failed ? "error" : "success",
        durationMs: null,
        attachments: [],
      });
    } else if (item.functionCallOutput) {
      const fc = item.functionCallOutput;
      const status = fc.status ?? "";
      const failed = fc.success === false || FAILED_STATUSES.has(status);
      blocks.push({
        type: "tool",
        id: `tool:${fc.callId || item.id}`,
        turnId: item.turnId,
        subagentId: fc.subagentId ?? undefined,
        callId: fc.callId || item.id,
        name: fc.name,
        arguments: cachedArgs.get(fc.callId) ?? "",
        output: fc.output,
        status: failed ? "error" : "success",
        durationMs: fc.durationMs,
        attachments: fc.attachments ?? [],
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
        automatic: false,
        requestedAtMs: cachedRequestedAt.get(u.callId) ?? Date.now(),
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
      });
    }
  }

  return {
    ...state,
    blocks,
    turnId: lastTurnId,
    loaded: true,
    needsReload: false,
    localSeq: seq,
  };
}

/** 将 `GetPendingUserInput` 返回的对账到块列表中（无待处理时不再保留陈旧 pending）。 */
export function reconcilePendingUserInput(
  state: KernelChatState,
  pending: KernelUserInputRequested | null,
): KernelChatState {
  if (!pending) {
    const hasStale = state.blocks.some(userInputBlockPending);
    if (!hasStale) return state;
    return {
      ...state,
      blocks: state.blocks.map((block) =>
        userInputBlockPending(block) ? { ...block, status: "cancelled" } : block,
      ),
    };
  }
  const index = state.blocks.findIndex(
    (block) => block.type === "userInput" && block.callId === pending.callId,
  );
  if (index >= 0) {
    const prev = state.blocks[index] as UserInputBlock;
    const next = state.blocks.slice();
    next[index] = {
      ...prev,
      question: pending.question,
      options: pending.options,
      timeoutMs: pending.timeoutMs,
      kind: pending.kind || "clarification",
      status: "pending",
    };
    return { ...state, blocks: next };
  }
  return {
    ...state,
    blocks: [
      ...state.blocks,
      {
        type: "userInput",
        id: `userInput:${pending.callId}`,
        turnId: state.turnId ?? "",
        callId: pending.callId,
        question: pending.question,
        options: pending.options,
        timeoutMs: pending.timeoutMs,
        kind: pending.kind || "clarification",
        status: "pending",
        answer: null,
        selectedOptionId: null,
        automatic: false,
        requestedAtMs: Date.now(),
      },
    ],
  };
}

/**
 * 在内核 `approval` 卡片的选项中查找「允许执行」选项 id（对齐 `rust-intro/src/runtime/command_guard.rs`）：
 * - 默认推荐项是 `option_1`（拒绝执行），**绝不能**按 `recommended` 自动选择；
 * - 仅针对 `kind === "approval"` 且 `status === "pending"` 返回允许项；
 * - 找不到明确的非拒绝放行项时返回 `null`（fail-closed）。
 */
export function findAutoApproveOption(block: KernelBlock): { id: string; label: string } | null {
  if (block.type !== "userInput" || block.kind !== "approval" || block.status !== "pending") {
    return null;
  }
  const byLabel = block.options.find(
    (opt) =>
      !opt.label.includes("拒绝") &&
      (opt.label.includes("允许") || opt.label.includes("批准") || opt.label.includes("放行")),
  );
  if (byLabel) return { id: byLabel.id, label: byLabel.label };
  const byId = block.options.find((opt) => opt.id === "option_2" && !opt.label.includes("拒绝"));
  if (byId) return { id: byId.id, label: byId.label };
  return null;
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
