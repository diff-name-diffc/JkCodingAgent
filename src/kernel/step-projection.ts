/**
 * 按「模型步」组织消息流的纯投影协议：
 * - 每个步骤内按 `think → 工具活动 → 草稿正文` 渲染；
 * - 每个回合段最后的主智能体正文作为「最终结论」外置：结论出现后整段过程默认折叠全部，
 *   单独渲染最终结论正文；尚未出现结论且回合运行中时过程段默认展开；
 * - 待处理的 `userInput` 审批/澄清卡片始终置底浮动。
 */

import {
  MAIN_OWNER,
  userInputBlockPending,
  type AgentBlock,
  type KernelBlock,
  type ReasoningBlock,
  type ToolBlock,
} from "./chat-types";

export interface KernelStep {
  key: string;
  reasoning: ReasoningBlock[];
  tools: ToolBlock[];
  drafts: AgentBlock[];
  extras: KernelBlock[];
  summaries: string[];
}

export type KernelRenderEntry =
  | {
      kind: "block";
      key: string;
      block: Exclude<KernelBlock, ReasoningBlock | ToolBlock>;
    }
  | {
      kind: "process";
      key: string;
      steps: KernelStep[];
      defaultOpen: boolean;
      running: boolean;
      reasoningCount: number;
      tools: ToolBlock[];
      draftCount: number;
    }
  | { kind: "conclusion"; key: string; block: AgentBlock };

type ProcessRenderEntry = Extract<KernelRenderEntry, { kind: "process" }>;

/** 列表行级渲染项：同一回合的过程摘要与结论合并为一行，共享左侧助手头像。 */
export type KernelListItem =
  | { kind: "block"; key: string; block: Extract<KernelRenderEntry, { kind: "block" }>["block"] }
  | {
      kind: "assistant";
      key: string;
      process: ProcessRenderEntry | null;
      conclusion: AgentBlock | null;
    };

export function groupKernelAssistantTurns(entries: KernelRenderEntry[]): KernelListItem[] {
  const items: KernelListItem[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.kind === "process") {
      const next = entries[i + 1];
      if (next?.kind === "conclusion") {
        items.push({
          kind: "assistant",
          key: entry.key,
          process: entry,
          conclusion: next.block,
        });
        i += 1;
      } else {
        items.push({ kind: "assistant", key: entry.key, process: entry, conclusion: null });
      }
      continue;
    }
    if (entry.kind === "conclusion") {
      items.push({
        kind: "assistant",
        key: entry.key,
        process: null,
        conclusion: entry.block,
      });
      continue;
    }
    items.push({ kind: "block", key: entry.key, block: entry.block });
  }
  return items;
}

/**
 * 过程段内部展示项：连续「无正文」步骤（只有 think / 工具，没有可见草稿正文或额外卡片）
 * 合并为一组相邻活动，带正文的步骤保持原顺序独立渲染。
 */
type KernelProcessItem =
  | {
      kind: "activity";
      key: string;
      reasoningCount: number;
      summaries: string[];
      tools: ToolBlock[];
    }
  | { kind: "step"; key: string; step: KernelStep };

function stepHasVisibleBody(step: KernelStep): boolean {
  return step.extras.length > 0 || step.drafts.some((d) => d.text.trim().length > 0);
}

export function groupKernelProcessItems(steps: KernelStep[]): KernelProcessItem[] {
  const items: KernelProcessItem[] = [];
  let pending: Extract<KernelProcessItem, { kind: "activity" }> | null = null;

  for (const step of steps) {
    if (stepHasVisibleBody(step)) {
      pending = null;
      items.push({ kind: "step", key: step.key, step });
      continue;
    }
    if (step.reasoning.length === 0 && step.tools.length === 0 && step.summaries.length === 0) {
      continue;
    }
    if (!pending) {
      pending = {
        kind: "activity",
        key: `activity:${step.key}`,
        reasoningCount: 0,
        summaries: [],
        tools: [],
      };
      items.push(pending);
    }
    pending.reasoningCount += step.reasoning.length;
    for (const s of step.summaries) {
      if (pending.summaries[pending.summaries.length - 1] !== s) {
        pending.summaries.push(s);
      }
    }
    pending.tools.push(...step.tools);
  }
  return items;
}

interface Segment {
  key: string;
  lead: Extract<KernelBlock, { type: "user" }> | null;
  blocks: KernelBlock[];
}

function isMainAgent(block: KernelBlock): block is AgentBlock {
  return block.type === "agent" && block.owner === MAIN_OWNER && !block.subagentId;
}

function makeStep(block: KernelBlock): KernelStep {
  return {
    key: `step:${block.id}`,
    reasoning: [],
    tools: [],
    drafts: [],
    extras: [],
    summaries: [],
  };
}

function appendSummaries(step: KernelStep, block: ReasoningBlock): void {
  step.reasoning.push(block);
  for (const s of block.summary) {
    if (step.summaries[step.summaries.length - 1] !== s) {
      step.summaries.push(s);
    }
  }
}

function buildSteps(blocks: KernelBlock[], skipIndex: number): KernelStep[] {
  const steps: KernelStep[] = [];
  let cur: KernelStep | null = null;

  for (let i = 0; i < blocks.length; i += 1) {
    if (i === skipIndex) continue;
    const block = blocks[i];
    if (block.type === "turnSummary") continue;
    let step: KernelStep | null = cur;
    if (block.type === "reasoning") {
      if (step && (step.tools.length > 0 || step.drafts.length > 0)) {
        step = null;
      }
      if (!step) {
        step = makeStep(block);
        steps.push(step);
      }
      cur = step;
      appendSummaries(step, block);
      continue;
    }
    if (!step) {
      step = makeStep(block);
      steps.push(step);
    }
    cur = step;
    if (block.type === "tool") {
      step.tools.push(block);
      continue;
    }
    if (isMainAgent(block)) {
      // 已完成一轮「草稿 + 工具」后再次出现的正文，视为下一轮工具循环的新步骤。
      if (step.drafts.length > 0 && step.tools.length > 0) {
        const fresh = makeStep(block);
        steps.push(fresh);
        cur = fresh;
        fresh.drafts.push(block);
        continue;
      }
      step.drafts.push(block);
      continue;
    }
    step.extras.push(block);
  }

  return steps;
}

/**
 * 将扁平块列表投影为按模型步聚合的渲染项。
 * @param running 当前线程是否仍有活动回合（区分末段是否已收敛）。
 */
export function projectKernelRenderEntries(
  blocks: KernelBlock[],
  running = false,
): KernelRenderEntry[] {
  const segments: Segment[] = [];
  const pendingInputs: Extract<KernelBlock, { type: "userInput" }>[] = [];
  let cur: Segment | null = null;
  let turnId = "";

  for (const block of blocks) {
    if (userInputBlockPending(block)) {
      pendingInputs.push(block);
      continue;
    }
    // 续跑等回合可能没有新的用户消息。按回合边界切分，前插旧页不会吞掉已有结论。
    const lead = block.type === "user" && block.originKind !== "steer";
    if (cur && (lead || (block.turnId && turnId && block.turnId !== turnId))) {
      segments.push(cur);
      cur = null;
    }
    turnId = block.turnId || (cur ? turnId : "");
    if (lead) {
      cur = { key: block.id, lead: block, blocks: [] };
      continue;
    }
    if (!cur) cur = { key: block.id, lead: null, blocks: [] };
    cur.blocks.push(block);
  }
  if (cur) segments.push(cur);

  const entries: KernelRenderEntry[] = [];
  segments.forEach((seg, idx) => {
    const settled = !running || idx < segments.length - 1;
    if (seg.lead) {
      entries.push({ kind: "block", key: seg.lead.id, block: seg.lead });
    }

    let lastMainIdx = -1;
    for (let i = 0; i < seg.blocks.length; i += 1) {
      if (isMainAgent(seg.blocks[i])) lastMainIdx = i;
    }

    let conclusionIdx = -1;
    if (lastMainIdx >= 0) {
      if (settled) {
        conclusionIdx = lastMainIdx;
      } else {
        const hasToolAfter = seg.blocks.some((b, i) => i > lastMainIdx && b.type === "tool");
        if (!hasToolAfter) conclusionIdx = lastMainIdx;
      }
    }

    const conclusion = conclusionIdx >= 0 ? (seg.blocks[conclusionIdx] as AgentBlock) : null;
    const steps = buildSteps(seg.blocks, conclusionIdx);

    if (steps.length > 0) {
      const reasoningCount = steps.reduce((acc, s) => acc + s.reasoning.length, 0);
      const tools = steps.flatMap((s) => s.tools);
      const draftCount = steps.reduce((acc, s) => acc + s.drafts.length, 0);
      entries.push({
        kind: "process",
        key: `process:${seg.key}`,
        steps,
        defaultOpen: !settled && !conclusion,
        running: running && !settled,
        reasoningCount,
        tools,
        draftCount,
      });
    }

    if (conclusion) {
      entries.push({ kind: "conclusion", key: `conclusion:${conclusion.id}`, block: conclusion });
    }
    for (const summary of seg.blocks) {
      if (summary.type !== "turnSummary" || !summary.message?.trim()) continue;
      if (summary.status !== "failed" && summary.status !== "cancelled") continue;
      entries.push({
        kind: "block",
        key: summary.id,
        block: {
          type: "notice",
          id: summary.id,
          turnId: summary.turnId,
          level: summary.status === "failed" ? "error" : "info",
          message: summary.message,
        },
      });
    }
  });

  for (const block of pendingInputs) {
    entries.push({ kind: "block", key: block.id, block });
  }
  return entries;
}
