import { describe, expect, it } from "vitest";
import type { KernelThreadEvent } from "../types/kernel";
import {
  createKernelChatState,
  type AgentBlock,
  type KernelChatState,
  type ToolBlock,
} from "./chat-types";
import {
  RETRY_WARNING_MARKER,
  applyKernelThreadEvent,
  beginKernelStream,
  beginKernelWatchStream,
  markKernelStreamEnded,
} from "./chat-reducer";
import {
  findAutoApproveOption,
  groupKernelRenderEntries,
  loadKernelTurnItems,
  reconcilePendingUserInput,
} from "./chat-load";

function ev(kind: string, data: Record<string, unknown>, seq = 1): KernelThreadEvent {
  return {
    sequence: seq,
    threadId: "t1",
    eventId: `e-${seq}`,
    timestamp: "2026-12-22T00:00:00Z",
    kind,
    data,
  };
}

describe("kernel chat-reducer draft block protocol", () => {
  it("streams draft block by (owner, itemId) and promotes to finalized markdown on agentMessage", () => {
    let s = beginKernelStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "msg_1", delta: "你" }, 1));
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "msg_1", delta: "好" }, 2));
    expect(s.blocks).toHaveLength(1);
    const draft = s.blocks[0] as AgentBlock;
    expect(draft.streaming).toBe(true);
    expect(draft.text).toBe("你好");
    expect(draft.id).toBe("main:msg_1");

    s = applyKernelThreadEvent(s, ev("agentMessage", { itemId: "msg_1", message: "你好！" }, 3));
    expect(s.blocks).toHaveLength(1);
    const done = s.blocks[0] as AgentBlock;
    expect(done.streaming).toBe(false);
    expect(done.text).toBe("你好！");
  });

  it("does not overwrite finalized item from previous turn when gateway reuses itemId", () => {
    let s = beginKernelStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "msg_1", delta: "第一轮" }, 1));
    s = applyKernelThreadEvent(
      s,
      ev("agentMessage", { itemId: "msg_1", message: "第一轮完成" }, 2),
    );
    s = markKernelStreamEnded(s);

    // 下一回合复用同一个 itemId
    s = beginKernelStream(s);
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "msg_1", delta: "第二轮" }, 3));
    s = applyKernelThreadEvent(
      s,
      ev("agentMessage", { itemId: "msg_1", message: "第二轮完成" }, 4),
    );

    const agents = s.blocks.filter((b): b is AgentBlock => b.type === "agent");
    expect(agents).toHaveLength(2);
    expect(agents[0].text).toBe("第一轮完成");
    expect(agents[1].text).toBe("第二轮完成");
    expect(agents[0].id).not.toBe(agents[1].id);
  });

  it("falls back to FIFO draft claim when agentMessage omits itemId", () => {
    let s = beginKernelStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "a1", delta: "第一段" }, 1));
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "a2", delta: "第二段" }, 2));
    s = applyKernelThreadEvent(s, ev("agentMessage", { message: "第一段终稿" }, 3));

    const agents = s.blocks.filter((b): b is AgentBlock => b.type === "agent");
    expect(agents[0].streaming).toBe(false);
    expect(agents[0].text).toBe("第一段终稿");
    expect(agents[1].streaming).toBe(true);
    expect(agents[1].text).toBe("第二段");
  });

  it("inserts reasoning before the earliest streaming main-agent draft block", () => {
    let s = beginKernelStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "m1", delta: "草稿" }, 1));
    s = applyKernelThreadEvent(s, ev("reasoning", { itemId: "r1", summary: ["先分析问题"] }, 2));

    expect(s.blocks.map((b) => b.type)).toEqual(["reasoning", "agent"]);
  });

  it("discards active main-agent draft on retry warning", () => {
    let s = beginKernelStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "m1", delta: "半截内容" }, 1));
    s = applyKernelThreadEvent(
      s,
      ev("warning", { message: `${RETRY_WARNING_MARKER} 2 次重试` }, 2),
    );
    expect(s.blocks.filter((b) => b.type === "agent")).toHaveLength(0);
    expect(s.blocks.some((b) => b.type === "notice")).toBe(true);
  });

  it("groups reasoning/tool/draft per model step, collapses process on final answer, and pins pending userInput last", () => {
    let s = beginKernelStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(s, ev("userMessage", { message: "问题" }, 1));
    s = applyKernelThreadEvent(s, ev("reasoning", { summary: ["思考 A"] }, 2));
    s = applyKernelThreadEvent(s, ev("agentMessage", { itemId: "m0", message: "第一步草稿" }, 3));
    s = applyKernelThreadEvent(
      s,
      ev("toolCallBegin", { callId: "c1", name: "ssh_exec", arguments: "{}" }, 4),
    );
    s = applyKernelThreadEvent(
      s,
      ev(
        "userInputRequested",
        { callId: "ui-1", question: "是否继续？", options: [], timeoutMs: 0, kind: "approval" },
        5,
      ),
    );
    s = applyKernelThreadEvent(
      s,
      ev("toolCallEnd", { callId: "c1", name: "ssh_exec", output: "ok", success: true }, 6),
    );
    s = applyKernelThreadEvent(s, ev("reasoning", { summary: ["思考 B"] }, 7));
    s = applyKernelThreadEvent(s, ev("agentMessage", { itemId: "m1", message: "草稿正文" }, 8));
    // 注：若思考 B 前没有工具间隔，则与思考 A 同组；本例在思考 A 后已有工具与草稿，故切分为第 2 步。

    // 工具批次已结束、又出现最终结论草稿：最终结论外置，过程段默认折叠全部。
    s = applyKernelThreadEvent(s, ev("agentMessage", { itemId: "m2", message: "最终结论" }, 9));
    const entries = groupKernelRenderEntries(s.blocks, true);
    expect(entries.map((e) => e.kind)).toEqual([
      "block", // user
      "process",
      "conclusion",
      "block", // pending userInput pinned to bottom
    ]);
    const proc = entries[1];
    if (proc.kind === "process") {
      expect(proc.defaultOpen).toBe(false);
      expect(proc.steps).toHaveLength(2);
      expect(proc.steps[0].summaries).toEqual(["思考 A"]);
      expect(proc.steps[0].tools.map((t) => t.callId)).toEqual(["c1"]);
      expect(proc.steps[0].drafts.map((d) => d.text)).toEqual(["第一步草稿"]);
      expect(proc.steps[1].summaries).toEqual(["思考 B"]);
      expect(proc.steps[1].tools).toHaveLength(0);
      expect(proc.steps[1].drafts.map((d) => d.text)).toEqual(["草稿正文"]);
    }
    const conc = entries[2];
    expect(conc.kind === "conclusion" && conc.block.text).toBe("最终结论");
    const last = entries[3];
    expect(last.kind === "block" && last.block.type === "userInput").toBe(true);
  });

  it("preserves cached toolCallBegin arguments across loadKernelTurnItems", () => {
    let s = beginKernelStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(
      s,
      ev("toolCallBegin", { callId: "c1", name: "ssh_exec", arguments: '{"command":"ls"}' }, 1),
    );
    s = loadKernelTurnItems(s, [
      {
        id: "it-1",
        turnId: "turn-1",
        timestamp: null,
        functionCallOutput: {
          callId: "c1",
          name: "ssh_exec",
          output: "file.txt",
          success: true,
          status: "completed",
          durationMs: 120,
          subagentId: null,
          attachments: [],
        },
      },
    ]);
    const tool = s.blocks.find((b): b is ToolBlock => b.type === "tool");
    expect(tool?.arguments).toBe('{"command":"ls"}');
    expect(tool?.output).toBe("file.txt");
  });

  it("reconciles stale pending userInput to cancelled when server reports none", () => {
    let s = createKernelChatState("t1");
    s = reconcilePendingUserInput(s, {
      callId: "ui-9",
      question: "确认？",
      options: [],
      timeoutMs: 0,
      kind: "approval",
    });
    expect(s.blocks[0].type).toBe("userInput");
    s = reconcilePendingUserInput(s, null);
    expect((s.blocks[0] as { status: string }).status).toBe("cancelled");
  });

  it("keeps running false on beginKernelWatchStream until first event arrives", () => {
    let s = beginKernelWatchStream(createKernelChatState("t1"));
    expect(s.running).toBe(false);
    expect(s.streamHadEvents).toBe(false);
    expect(s.lastSequence).toBe(-1);

    s = applyKernelThreadEvent(s, ev("turnStarted", { turnId: "turn-2" }, 0));
    expect(s.running).toBe(true);
    expect(s.streamHadEvents).toBe(true);
    expect(s.lastSequence).toBe(0);
    expect(s.turnId).toBe("turn-2");
  });

  it("ignores duplicate sequence frames replayed within the same stream", () => {
    let s = beginKernelWatchStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(s, ev("userMessage", { message: "你好" }, 0));
    s = applyKernelThreadEvent(s, ev("userMessage", { message: "你好" }, 0));
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "m1", delta: "hi" }, 1));
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "m1", delta: "hi" }, 1));
    s = applyKernelThreadEvent(s, ev("agentMessage", { itemId: "m1", message: "hi!" }, 2));
    s = applyKernelThreadEvent(s, ev("agentMessage", { itemId: "m1", message: "hi!" }, 2));

    expect(s.blocks.map((b) => b.type)).toEqual(["user", "agent"]);
    expect((s.blocks[1] as AgentBlock).text).toBe("hi!");
  });

  it("replays an active turn cleanly on top of finished GetThread items", () => {
    let s = loadKernelTurnItems(createKernelChatState("t1"), [
      {
        id: "u1",
        turnId: "turn-1",
        timestamp: null,
        userMessage: { content: [{ inputText: "第一问" }], origin: null },
      },
      {
        id: "m1",
        turnId: "turn-1",
        timestamp: null,
        agentMessage: { text: "第一答", subagentId: null },
      },
    ]);
    s = beginKernelWatchStream(s);
    s = applyKernelThreadEvent(s, ev("turnStarted", { turnId: "turn-2" }, 0));
    s = applyKernelThreadEvent(s, ev("userMessage", { message: "第二问" }, 1));
    s = applyKernelThreadEvent(s, ev("userMessage", { message: "第二问" }, 2));
    s = applyKernelThreadEvent(s, ev("reasoning", { summary: ["分析第二问"] }, 3));
    s = applyKernelThreadEvent(
      s,
      ev("toolCallBegin", { callId: "c2", name: "ssh_exec", arguments: '{"cmd":"pwd"}' }, 4),
    );
    s = applyKernelThreadEvent(
      s,
      ev("toolCallEnd", { callId: "c2", name: "ssh_exec", output: "/root", success: true }, 5),
    );
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "m1", delta: "第二" }, 6));
    s = applyKernelThreadEvent(s, ev("agentMessage", { itemId: "m1", message: "第二答" }, 7));

    expect(s.blocks.map((b) => b.type)).toEqual([
      "user",
      "agent",
      "user",
      "reasoning",
      "tool",
      "agent",
    ]);
    const agents = s.blocks.filter((b): b is AgentBlock => b.type === "agent");
    expect(agents[0].text).toBe("第一答");
    expect(agents[1].text).toBe("第二答");
    expect(agents[1].streaming).toBe(false);
    expect(s.blocks.filter((b) => b.type === "user")).toHaveLength(2);
  });

  it("deduplicates reasoning against the draft-block insertion anchor neighbor", () => {
    let s = beginKernelWatchStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(s, ev("agentMessageDelta", { itemId: "m1", delta: "草稿" }, 1));
    s = applyKernelThreadEvent(s, ev("reasoning", { itemId: "r1", summary: ["思考"] }, 2));
    s = applyKernelThreadEvent(s, ev("reasoning", { itemId: "r2", summary: ["思考"] }, 3));

    expect(s.blocks.filter((b) => b.type === "reasoning")).toHaveLength(1);
    expect(s.blocks.map((b) => b.type)).toEqual(["reasoning", "agent"]);
  });

  it("picks allow option (not recommended reject) only for pending approval cards", () => {
    const approval = {
      type: "userInput" as const,
      id: "userInput:a1",
      turnId: "turn-1",
      callId: "a1",
      question: "执行高危命令？",
      options: [
        { id: "option_1", label: "拒绝执行", description: null, recommended: true },
        { id: "option_2", label: "允许执行", description: null, recommended: false },
      ],
      timeoutMs: 600_000,
      kind: "approval",
      status: "pending",
      answer: null,
      selectedOptionId: null,
      automatic: false,
      requestedAtMs: 0,
    };
    expect(findAutoApproveOption(approval)).toEqual({ id: "option_2", label: "允许执行" });
    expect(findAutoApproveOption({ ...approval, kind: "clarification" })).toBeNull();
    expect(findAutoApproveOption({ ...approval, status: "answered" })).toBeNull();
    expect(
      findAutoApproveOption({
        ...approval,
        options: [{ id: "option_1", label: "拒绝执行", description: null, recommended: true }],
      }),
    ).toBeNull();
  });
});

describe("step-wise render protocol", () => {
  function toolStep(
    s: KernelChatState,
    seqBase: number,
    itemId: string,
    draftText: string,
    callId: string,
    toolName: string,
  ): KernelChatState {
    let next = applyKernelThreadEvent(
      s,
      ev("agentMessageDelta", { itemId, delta: draftText }, seqBase),
    );
    next = applyKernelThreadEvent(
      next,
      ev("reasoning", { itemId: `r-${itemId}`, summary: [`思考 ${itemId}`] }, seqBase + 1),
    );
    next = applyKernelThreadEvent(
      next,
      ev("agentMessage", { itemId, message: draftText }, seqBase + 2),
    );
    next = applyKernelThreadEvent(
      next,
      ev("toolCallBegin", { callId, name: toolName, arguments: "{}" }, seqBase + 3),
    );
    return applyKernelThreadEvent(
      next,
      ev("toolCallEnd", { callId, name: toolName, output: "done", success: true }, seqBase + 4),
    );
  }

  it("produces think → tools → draft steps per model step and expands only while conclusion absent", () => {
    let s = beginKernelStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(s, ev("userMessage", { message: "全面测试" }, 1));
    s = toolStep(s, 10, "m1", "第一步草稿正文", "c1", "mcp__jk-tools__ssh_list_servers");
    s = toolStep(s, 20, "m2", "第二步草稿正文", "c2", "mcp__jk-tools__ssh_exec");

    const running = groupKernelRenderEntries(s.blocks, true);
    expect(running.map((e) => e.kind)).toEqual(["block", "process"]);
    const proc1 = running[1];
    if (proc1.kind !== "process") throw new Error("expected process entry");
    expect(proc1.defaultOpen).toBe(true);
    expect(proc1.steps).toHaveLength(2);
    expect(proc1.steps[0].summaries).toEqual(["思考 m1"]);
    expect(proc1.steps[0].drafts[0].text).toBe("第一步草稿正文");
    expect(proc1.steps[0].tools.map((t) => t.name)).toEqual(["mcp__jk-tools__ssh_list_servers"]);
    expect(proc1.steps[1].summaries).toEqual(["思考 m2"]);
    expect(proc1.steps[1].drafts[0].text).toBe("第二步草稿正文");

    // 最终结论流式到达（无后续工具）→ 过程段立即折叠全部，正文单独外置渲染。
    s = applyKernelThreadEvent(
      s,
      ev("agentMessageDelta", { itemId: "m3", delta: "最终结论前半" }, 30),
    );
    const streamingConclusion = groupKernelRenderEntries(s.blocks, true);
    expect(streamingConclusion.map((e) => e.kind)).toEqual(["block", "process", "conclusion"]);
    const proc2 = streamingConclusion[1];
    if (proc2.kind !== "process") throw new Error("expected process entry");
    expect(proc2.defaultOpen).toBe(false);
    const conc2 = streamingConclusion[2];
    expect(conc2.kind === "conclusion" && conc2.block.text).toBe("最终结论前半");

    // 若随后发现该正文其实是中间旁白（又发起了工具调用），它自动回到步骤草稿正文。
    s = applyKernelThreadEvent(
      s,
      ev("toolCallBegin", { callId: "c3", name: "ssh_exec", arguments: "{}" }, 31),
    );
    const regrouped = groupKernelRenderEntries(s.blocks, true);
    expect(regrouped.map((e) => e.kind)).toEqual(["block", "process"]);
    const proc3 = regrouped[1];
    if (proc3.kind !== "process") throw new Error("expected process entry");
    expect(proc3.defaultOpen).toBe(true);
    const flatDrafts = proc3.steps.flatMap((st) => st.drafts.map((d) => d.text));
    expect(flatDrafts).toContain("最终结论前半");

    // 回合结束后：最后一个主智能体正文成为最终结论，过程全部默认折叠。
    s = applyKernelThreadEvent(
      s,
      ev("toolCallEnd", { callId: "c3", name: "ssh_exec", output: "ok", success: true }, 32),
    );
    s = applyKernelThreadEvent(s, ev("agentMessage", { itemId: "m4", message: "真正终稿" }, 33));
    s = applyKernelThreadEvent(s, ev("turnComplete", { turnId: s.turnId }, 34));
    const finished = groupKernelRenderEntries(s.blocks, false);
    const concLast = finished[finished.length - 1];
    expect(concLast?.kind === "conclusion" && concLast.block.text).toBe("真正终稿");
    const procFinished = finished.find((e) => e.kind === "process");
    expect(procFinished?.kind === "process" && procFinished.defaultOpen).toBe(false);
  });

  it("ignores functionCallArgumentsDelta phantom itemIds and request_user_input tool events", () => {
    let s = beginKernelStream(createKernelChatState("t1"));
    s = applyKernelThreadEvent(
      s,
      ev("functionCallArgumentsDelta", { itemId: "fc_call_00_abc", delta: '{"cmd":"ls"}' }, 1),
    );
    expect(s.blocks.filter((b) => b.type === "tool")).toHaveLength(0);

    s = applyKernelThreadEvent(
      s,
      ev("toolCallDecision", { callId: "call_00_abc", name: "exec_command" }, 2),
    );
    s = applyKernelThreadEvent(
      s,
      ev(
        "toolCallBegin",
        { callId: "call_00_abc", name: "exec_command", arguments: '{"cmd":"ls"}' },
        3,
      ),
    );
    s = applyKernelThreadEvent(
      s,
      ev(
        "toolCallEnd",
        { callId: "call_00_abc", name: "exec_command", output: "ok", success: true },
        4,
      ),
    );
    // 官方工作台口径：request_user_input 走 userInput 卡片，不渲染为工具行。
    s = applyKernelThreadEvent(
      s,
      ev("toolCallDecision", { callId: "ui-call", name: "request_user_input" }, 5),
    );
    s = applyKernelThreadEvent(
      s,
      ev("toolCallBegin", { callId: "ui-call", name: "request_user_input", arguments: "{}" }, 6),
    );
    s = applyKernelThreadEvent(
      s,
      ev(
        "toolCallEnd",
        { callId: "ui-call", name: "request_user_input", output: "ok", success: true },
        7,
      ),
    );

    const tools = s.blocks.filter((b) => b.type === "tool");
    expect(tools).toHaveLength(1);
    expect(tools[0].name).toBe("exec_command");
    expect(tools[0].status).toBe("success");
  });

  it("separates historical turns into per-turn process + conclusion and keeps steer inside same turn", () => {
    const state = loadKernelTurnItems(createKernelChatState("t1"), [
      {
        id: "u1",
        turnId: "t-1",
        timestamp: null,
        userMessage: { content: [{ inputText: "第一轮" }], origin: null },
      },
      { id: "r1", turnId: "t-1", timestamp: null, reasoning: { summary: ["第一轮思考"] } },
      {
        id: "a1",
        turnId: "t-1",
        timestamp: null,
        agentMessage: { text: "第一轮过程说明", subagentId: null },
      },
      {
        id: "fc1",
        turnId: "t-1",
        timestamp: null,
        functionCallOutput: {
          callId: "c1",
          name: "ssh_exec",
          output: "ok",
          success: true,
          status: "completed",
          durationMs: 10,
          subagentId: null,
          attachments: [],
        },
      },
      { id: "r2", turnId: "t-1", timestamp: null, reasoning: { summary: ["第二轮思考"] } },
      {
        id: "a2",
        turnId: "t-1",
        timestamp: null,
        agentMessage: { text: "第一轮最终答复", subagentId: null },
      },
      {
        id: "u2",
        turnId: "t-2",
        timestamp: null,
        userMessage: { content: [{ inputText: "第二轮" }], origin: null },
      },
      {
        id: "a3",
        turnId: "t-2",
        timestamp: null,
        agentMessage: { text: "第二轮答复", subagentId: null },
      },
    ]);

    const entries = groupKernelRenderEntries(state.blocks, false);
    expect(entries.map((e) => e.kind)).toEqual([
      "block",
      "process",
      "conclusion",
      "block",
      "conclusion",
    ]);
    const p1 = entries[1];
    if (p1.kind !== "process") throw new Error("expected process");
    expect(p1.defaultOpen).toBe(false);
    // 第一轮「过程说明」归入对应步骤草稿正文（与 think/工具同组），终稿单独外置。
    expect(p1.steps.flatMap((st) => st.drafts.map((d) => d.text))).toEqual(["第一轮过程说明"]);
    expect(p1.steps.flatMap((st) => st.tools.map((t) => t.callId))).toEqual(["c1"]);
    const c1 = entries[2];
    expect(c1.kind === "conclusion" && c1.block.text).toBe("第一轮最终答复");
  });
});
