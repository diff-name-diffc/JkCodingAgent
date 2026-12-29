import { describe, expect, it } from "vitest";
import {
  MAIN_OWNER,
  type AgentBlock,
  type ReasoningBlock,
  type ToolBlock,
  type ToolStatus,
  type UserBlock,
  type UserInputBlock,
} from "./chat-types";
import {
  groupKernelAssistantTurns,
  groupKernelProcessItems,
  projectKernelRenderEntries,
  type KernelStep,
} from "./step-projection";

function userBlock(id: string, originKind = "user"): UserBlock {
  return { id, turnId: "t1", type: "user", text: `问 ${id}`, images: [], originKind };
}

function agentBlock(
  id: string,
  text: string,
  opts: { owner?: string; subagentId?: string } = {},
): AgentBlock {
  return {
    id,
    turnId: "t1",
    type: "agent",
    owner: opts.owner ?? MAIN_OWNER,
    subagentId: opts.subagentId,
    itemId: id,
    text,
    streaming: false,
    streamId: 1,
  };
}

function reasoningBlock(id: string, summary: string[]): ReasoningBlock {
  return { id, turnId: "t1", type: "reasoning", summary };
}

function toolBlock(id: string, status: ToolStatus = "success"): ToolBlock {
  return {
    id,
    turnId: "t1",
    type: "tool",
    callId: `call-${id}`,
    name: "ssh_exec",
    arguments: "{}",
    output: status === "success" ? "ok" : null,
    status,
    durationMs: 12,
    attachments: [],
  };
}

function userInputBlock(id: string, status: string): UserInputBlock {
  return {
    id,
    turnId: "t1",
    type: "userInput",
    callId: `call-${id}`,
    question: "确认继续？",
    options: [],
    timeoutMs: 60_000,
    kind: "approval",
    status,
    answer: null,
    selectedOptionId: null,
    automatic: false,
    requestedAtMs: 100,
  };
}

function processEntry(entries: ReturnType<typeof projectKernelRenderEntries>, index = 0) {
  const procs = entries.filter((e) => e.kind === "process");
  return procs[index];
}

describe("projectKernelRenderEntries", () => {
  it("分页前插时无新用户消息的续跑回合也保留独立结论和列表锚点", () => {
    const latest = { ...agentBlock("latest", "续跑"), turnId: "turn-2" };
    const before = projectKernelRenderEntries([latest]);
    const after = projectKernelRenderEntries([agentBlock("earlier", "较早结论"), latest]);
    expect(after.map((e) => e.kind)).toEqual(["conclusion", "conclusion"]);
    expect(after[1].key).toBe(before[0].key);
  });

  it("turnSummary 记账块不产生空执行过程披露组", () => {
    const summary = (id: string) => ({
      id,
      turnId: "t1",
      type: "turnSummary" as const,
      status: "completed",
      failedToolCalls: 0,
    });
    const pureConclusion = projectKernelRenderEntries(
      [userBlock("u1"), summary("sum-1"), agentBlock("a1", "结论"), summary("sum-2")],
      false,
    );
    expect(pureConclusion.map((entry) => entry.kind)).toEqual(["block", "conclusion"]);

    const withTool = projectKernelRenderEntries(
      [userBlock("u2"), summary("sum-3"), toolBlock("tool-1"), summary("sum-4")],
      false,
    );
    const proc = processEntry(withTool);
    expect(proc?.kind).toBe("process");
    expect(proc && proc.kind === "process" ? proc.steps : []).toHaveLength(1);
  });

  it("收敛回合把最后一条主智能体正文外置为结论，过程默认折叠", () => {
    const blocks = [
      userBlock("u1"),
      reasoningBlock("r1", ["先分析"]),
      toolBlock("t1"),
      agentBlock("a1", "过程草稿"),
      agentBlock("a2", "最终结论"),
    ];
    const entries = projectKernelRenderEntries(blocks, false);

    expect(entries.map((e) => e.kind)).toEqual(["block", "process", "conclusion"]);
    const proc = processEntry(entries);
    expect(proc && proc.kind === "process" ? proc.defaultOpen : undefined).toBe(false);
    expect(proc && proc.kind === "process" ? proc.running : undefined).toBe(false);
    expect(proc && proc.kind === "process" ? proc.reasoningCount : -1).toBe(1);
    expect(proc && proc.kind === "process" ? proc.tools.length : -1).toBe(1);
    expect(proc && proc.kind === "process" ? proc.draftCount : -1).toBe(1);
    const conclusion = entries[2];
    expect(conclusion.kind === "conclusion" ? conclusion.block.id : "").toBe("a2");
  });

  it("运行中草稿后还有工具时不外置结论且过程展开；最后正文后无工具时外置结论", () => {
    const midTurn = projectKernelRenderEntries(
      [userBlock("u1"), agentBlock("d1", "先看看"), toolBlock("t1", "running")],
      true,
    );
    const midProc = processEntry(midTurn);
    expect(midTurn.some((e) => e.kind === "conclusion")).toBe(false);
    expect(midProc && midProc.kind === "process" ? midProc.defaultOpen : undefined).toBe(true);
    expect(midProc && midProc.kind === "process" ? midProc.running : undefined).toBe(true);
    expect(
      midProc && midProc.kind === "process"
        ? midProc.tools.filter((tool) => tool.status === "running").length
        : -1,
    ).toBe(1);

    const lateTurn = projectKernelRenderEntries(
      [
        userBlock("u1"),
        agentBlock("d1", "先看看"),
        toolBlock("t1", "success"),
        agentBlock("d2", "当前回复正文"),
      ],
      true,
    );
    expect(lateTurn.some((e) => e.kind === "conclusion")).toBe(true);
    const lateProc = processEntry(lateTurn);
    expect(lateProc && lateProc.kind === "process" ? lateProc.running : undefined).toBe(true);
  });

  it("思考/工具/草稿循环在草稿后出现下一轮思考时切分为多个模型步", () => {
    const entries = projectKernelRenderEntries(
      [
        userBlock("u1"),
        reasoningBlock("r1", ["s1"]),
        toolBlock("t1"),
        agentBlock("d1", "草稿一"),
        reasoningBlock("r2", ["s2"]),
        toolBlock("t2", "error"),
      ],
      true,
    );
    const proc = processEntry(entries);
    expect(proc && proc.kind === "process" ? proc.steps.length : -1).toBe(2);
    expect(proc && proc.kind === "process" ? proc.reasoningCount : -1).toBe(2);
    expect(proc && proc.kind === "process" ? proc.tools.length : -1).toBe(2);
    expect(proc && proc.kind === "process" ? proc.draftCount : -1).toBe(1);
    expect(
      proc && proc.kind === "process"
        ? proc.tools.filter((tool) => tool.status === "error").length
        : -1,
    ).toBe(1);
    const firstStep: KernelStep | undefined =
      proc && proc.kind === "process" ? proc.steps[0] : undefined;
    expect(firstStep?.summaries).toEqual(["s1"]);
  });

  it("非主智能体正文不充当结论；steer 输入不切分新回合段", () => {
    const entries = projectKernelRenderEntries(
      [
        userBlock("u1"),
        agentBlock("sub1", "子智能体中间文本", { owner: "sub-1", subagentId: "sub-1" }),
        userBlock("steer-1", "steer"),
        agentBlock("main-1", "主结论"),
      ],
      false,
    );
    // steer 不拆段 → 只有一个 process 段与一个 conclusion
    const procs = entries.filter((e) => e.kind === "process");
    expect(procs).toHaveLength(1);
    const firstExtras = procs[0] && procs[0].kind === "process" ? procs[0].steps[0].extras : [];
    expect(firstExtras.map((b) => b.id)).toEqual(["sub1", "steer-1"]);
    expect(entries.filter((e) => e.kind === "block")).toHaveLength(1);
    expect(entries[entries.length - 1].kind).toBe("conclusion");
  });

  it("前序回合段在后续回合运行时按已收敛处理；pending userInput 始终置底", () => {
    const entries = projectKernelRenderEntries(
      [
        userBlock("u1"),
        toolBlock("t1", "success"),
        agentBlock("a-seg1", "第一段结论"),
        userInputBlock("ui-pending", "pending"),
        userBlock("u2"),
        toolBlock("t2", "running"),
        userInputBlock("ui-done", "answered"),
      ],
      true,
    );
    const procs = entries.filter((e) => e.kind === "process");
    expect(procs).toHaveLength(2);
    expect(procs[0] && procs[0].kind === "process" ? procs[0].running : true).toBe(false);
    expect(procs[1] && procs[1].kind === "process" ? procs[1].running : false).toBe(true);

    const last = entries[entries.length - 1];
    expect(last.kind === "block" ? last.block.id : "").toBe("ui-pending");
    // 已应答的 userInput 留在原过程步骤内，不浮动到底部
    const secondSteps = procs[1] && procs[1].kind === "process" ? procs[1].steps : [];
    expect(secondSteps.some((s) => s.extras.some((b) => b.id === "ui-done"))).toBe(true);
  });
});

function makeKernelStep(id: string, opts: Partial<KernelStep> = {}): KernelStep {
  return {
    key: `step:${id}`,
    reasoning: opts.reasoning ?? [],
    tools: opts.tools ?? [],
    drafts: opts.drafts ?? [],
    extras: opts.extras ?? [],
    summaries: opts.summaries ?? [],
  };
}

describe("groupKernelProcessItems", () => {
  it("连续无正文步骤合并为一个活动折叠块，遇到正文或 extras 时切分", () => {
    const steps = [
      makeKernelStep("s1", {
        reasoning: [reasoningBlock("r1", ["s1"])],
        summaries: ["s1"],
        tools: [toolBlock("t1")],
      }),
      makeKernelStep("s2", {
        reasoning: [reasoningBlock("r2", ["s2"])],
        summaries: ["s2"],
        tools: [toolBlock("t2", "running")],
      }),
      makeKernelStep("s3", { drafts: [agentBlock("d1", "中间旁白正文")] }),
      makeKernelStep("s4", { tools: [toolBlock("t3"), toolBlock("t4")] }),
      makeKernelStep("s5", {
        reasoning: [reasoningBlock("r3", ["s3"])],
        summaries: ["s3"],
      }),
    ];

    const items = groupKernelProcessItems(steps);
    expect(items.map((i) => i.kind)).toEqual(["activity", "step", "activity"]);
    const first = items[0];
    if (first.kind !== "activity") throw new Error("expected activity item");
    expect(first.reasoningCount).toBe(2);
    expect(first.summaries).toEqual(["s1", "s2"]);
    expect(first.tools.map((t) => t.id)).toEqual(["t1", "t2"]);
    const last = items[2];
    if (last.kind !== "activity") throw new Error("expected activity item");
    expect(last.tools.map((t) => t.id)).toEqual(["t3", "t4"]);
    expect(last.reasoningCount).toBe(1);
  });

  it("草稿仅有空白字符时视为无正文；携带 extras 或有效正文的步骤独立保留", () => {
    const steps = [
      makeKernelStep("s1", {
        drafts: [agentBlock("d-blank", "   \n")],
        tools: [toolBlock("t1")],
      }),
      makeKernelStep("s2", {
        reasoning: [reasoningBlock("r1", ["s1"])],
        summaries: ["s1"],
        extras: [userBlock("steer-1", "steer")],
      }),
      makeKernelStep("s3", { drafts: [agentBlock("d-body", "有效正文")] }),
      makeKernelStep("s4", {}),
    ];

    const items = groupKernelProcessItems(steps);
    expect(items.map((i) => i.kind)).toEqual(["activity", "step", "step"]);
  });
});

describe("groupKernelAssistantTurns", () => {
  it("同一回合过程与结论合并为一个助手行，不跨回合合并", () => {
    const entries = projectKernelRenderEntries(
      [
        userBlock("u1"),
        toolBlock("t1", "success"),
        agentBlock("a1", "第一回合结论"),
        userBlock("u2"),
        toolBlock("t2", "running"),
      ],
      true,
    );
    const items = groupKernelAssistantTurns(entries);
    expect(items.map((i) => i.kind)).toEqual(["block", "assistant", "block", "assistant"]);
    const first = items[1];
    if (first.kind !== "assistant") throw new Error("expected assistant");
    expect(first.conclusion?.id).toBe("a1");
    expect(first.process?.tools.map((t) => t.id)).toEqual(["t1"]);
    const second = items[3];
    if (second.kind !== "assistant") throw new Error("expected assistant");
    expect(second.conclusion).toBeNull();
    expect(second.process?.running).toBe(true);
  });

  it("纯文本结论（无过程步骤）也生成助手行，pending 审批保持 block 行置底", () => {
    const entries = projectKernelRenderEntries([
      userBlock("u1"),
      agentBlock("a-only", "直接回复"),
      userInputBlock("ui-1", "pending"),
    ]);
    const items = groupKernelAssistantTurns(entries);
    expect(items.map((i) => i.kind)).toEqual(["block", "assistant", "block"]);
    const reply = items[1];
    if (reply.kind !== "assistant") throw new Error("expected assistant");
    expect(reply.process).toBeNull();
    expect(reply.conclusion?.id).toBe("a-only");
    const last = items[2];
    expect(last.kind === "block" ? last.block.id : "").toBe("ui-1");
  });
});
