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
import { projectKernelRenderEntries, type KernelStep } from "./step-projection";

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
    expect(proc && proc.kind === "process" ? proc.toolCount : -1).toBe(1);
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
    expect(midProc && midProc.kind === "process" ? midProc.runningTools : -1).toBe(1);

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
    expect(proc && proc.kind === "process" ? proc.toolCount : -1).toBe(2);
    expect(proc && proc.kind === "process" ? proc.draftCount : -1).toBe(1);
    expect(proc && proc.kind === "process" ? proc.errorTools : -1).toBe(1);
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
