import { projectKernelRenderEntries } from "./step-projection";
import { describe, expect, it } from "vitest";
import type { KernelTurnItem } from "../types/kernel";
import { createKernelChatState, type KernelChatState } from "./chat-types";
import {
  addOptimisticUserMessage,
  applyKernelThreadEvent,
  beginKernelStream,
  markKernelStreamEnded,
} from "./chat-reducer";
import { loadKernelTurnItems } from "./chat-load";

function emit(state: KernelChatState, kind: string, data: Record<string, unknown>) {
  return applyKernelThreadEvent(state, {
    kind,
    data,
    threadId: state.threadId,
    eventId: state.turnId ?? "",
    timestamp: "",
    sequence: state.lastSequence + 1,
  });
}

function toolOutput(turnId: string, subagentId: string | null = null): KernelTurnItem {
  return {
    id: "fc-1",
    turnId,
    timestamp: null,
    functionCallOutput: {
      callId: "call",
      name: "shell",
      subagentId,
      output: "",
      success: true,
      status: "success",
      durationMs: 10,
      attachments: [],
    },
  };
}

describe("直播与历史回放的一致性", () => {
  it("命令运行中表示交互进程存活，不受事件流关闭影响；取消优先于退出码", () => {
    const commands = ["running", "cancelled", "failure", "success"].map((status) => ({
      id: status,
      turnId: "turn",
      timestamp: null,
      commandExecution: {
        callId: status,
        command: "test",
        aggregatedOutput: null,
        status,
        exitCode: status === "cancelled" ? 1 : null,
        subagentId: null,
      },
    }));
    const replay = loadKernelTurnItems(createKernelChatState("th"), commands);
    expect(markKernelStreamEnded(replay).blocks).toMatchObject([
      { status: "interactive" },
      { status: "cancelled" },
      { status: "error" },
      { status: "success" },
    ]);
  });

  it("子智能体与主回合的用量缺失标记保留在流状态及历史回放中", () => {
    const subagent = {
      subagentId: "s",
      taskId: "task",
      status: "completed",
      prompt: "任务",
      mcpTools: [],
      durationMs: 300,
      modelCalls: 1,
      modelRequestAttempts: 1,
      totalTokens: 33,
      usageIncomplete: true,
      error: null,
    };
    let state = beginKernelStream(createKernelChatState("th"));
    state = emit(state, "subagentCompleted", subagent);
    state = emit(state, "tokenCount", { totalTokens: 55, usageIncomplete: true });
    state = emit(state, "turnFinished", { usage: { totalTokens: 55, usageIncomplete: true } });
    expect(state).toMatchObject({
      blocks: [{ totalTokens: 33, usageIncomplete: true }],
      totalTokens: 55,
      usageIncomplete: true,
      lastRun: { usage: { usageIncomplete: true } },
    });
    const replay = loadKernelTurnItems(state, [
      { id: "s", turnId: "turn", timestamp: null, subagent },
    ]);
    expect(replay.blocks).toMatchObject([{ totalTokens: 33, usageIncomplete: true }]);
  });

  it.each([
    ["failed", "error"],
    ["cancelled", "info"],
  ])("回放 %s 时在折叠区之外显示原因", (status, level) => {
    const replay = loadKernelTurnItems(createKernelChatState("th"), [
      {
        id: "summary",
        turnId: "turn",
        timestamp: null,
        turnSummary: { turnId: "turn", status, failedToolCalls: 0, message: "回合终止原因" },
      },
    ]);
    expect(projectKernelRenderEntries(replay.blocks)).toMatchObject([
      { kind: "block", block: { type: "notice", level, message: "回合终止原因" } },
    ]);
  });

  it.each([
    ["success", true, "success"],
    ["failure", null, "error"],
    ["aborted", null, "error"],
    ["cancelled", false, "cancelled"],
    ["unrecorded", false, "unknown"],
    [null, null, "unknown"],
  ])("工具结果 %s 不会因 success=%s 误判", (status, success, expected) => {
    const item = toolOutput("turn");
    const tool = item.functionCallOutput!;
    tool.status = status;
    tool.success = success;
    const base = createKernelChatState("th");
    const live = emit(beginKernelStream(base), "toolCallEnd", tool);
    const loaded = loadKernelTurnItems(base, [item]);
    expect(live.blocks[0]).toMatchObject({ status: expected });
    expect(loaded.blocks[0]).toMatchObject({ status: expected });
  });

  it("同一 callId 在主/子智能体及不同回合分别保留参数、输出与唯一 key", () => {
    let state = createKernelChatState("th");
    const items: KernelTurnItem[] = [];
    for (const turnId of ["t1", "t2"]) {
      state = emit(beginKernelStream(state), "turnStarted", { turnId });
      for (const subagentId of [null, "sub"]) {
        const args = `${turnId}-${subagentId ?? "main"}`;
        state = emit(state, "toolCallBegin", { callId: "call", subagentId, arguments: args });
        state = emit(state, "toolCallEnd", {
          callId: "call",
          subagentId,
          output: args,
          success: true,
        });
        items.push(toolOutput(turnId, subagentId));
      }
      state = markKernelStreamEnded(state);
    }
    expect(state.blocks).toMatchObject([
      { output: "t1-main" },
      { output: "t1-sub" },
      { output: "t2-main" },
      { output: "t2-sub" },
    ]);
    const replay = loadKernelTurnItems(state, items);
    for (const blocks of [state.blocks, replay.blocks]) {
      expect(new Set(blocks.map((b) => b.id)).size).toBe(4);
      expect(blocks).toMatchObject([
        { arguments: "t1-main" },
        { arguments: "t1-sub" },
        { arguments: "t2-main" },
        { arguments: "t2-sub" },
      ]);
    }
  });

  it("同一回合复用 itemId 时优先认领活跃草稿，回放也不会产生重复 key", () => {
    let state = beginKernelStream(createKernelChatState("th"));
    state = emit(state, "agentMessage", { itemId: "a", message: "第一步" });
    state = emit(state, "agentMessageDelta", { itemId: "a", delta: "第二" });
    state = emit(state, "agentMessage", { itemId: "a", message: "第二步" });
    expect(state.blocks).toMatchObject([
      { text: "第一步", streaming: false },
      { text: "第二步", streaming: false },
    ]);
    const replay = loadKernelTurnItems(
      state,
      ["第一步", "第二步"].map((text) => ({
        id: "a",
        turnId: "t1",
        timestamp: null,
        agentMessage: { text, subagentId: null },
      })),
    );
    expect(new Set(replay.blocks.map((b) => b.id)).size).toBe(2);
    const next = emit(beginKernelStream(replay), "userMessage", { message: "下一轮" });
    const streaming = emit(next, "agentMessageDelta", { itemId: "a", delta: "草稿" });
    expect(new Set(streaming.blocks.map((b) => b.id)).size).toBe(4);
  });

  it("内核附加图片路径后仍认领本轮乐观消息，历史重载保留缩略图", () => {
    const images = ["chat-image://img"];
    const origin = { turnId: "turn", requestId: "turn", kind: "submit" };
    const text = "分析图片\n\n[附加图片路径]\n- 附图文件：/tmp/abc.png";
    let state = addOptimisticUserMessage(
      beginKernelStream(createKernelChatState("th")),
      "分析图片",
      images,
    );
    state = emit(state, "userMessage", { origin, message: text });
    expect(state.blocks).toMatchObject([{ type: "user", text, images }]);
    const replay = loadKernelTurnItems(state, [
      {
        id: "msg",
        turnId: "turn",
        timestamp: null,
        userMessage: { origin, content: [{ inputText: text }] },
      },
    ]);
    expect(replay.blocks).toMatchObject([{ type: "user", text, images }]);
  });

  it("冷启动回放与实时消息都能从当前会话的完整尾注恢复附图", () => {
    const raw =
      "检查截图\n\n[附加图片路径]\n- 附图文件：/Users/a b/.jkcodingagent/chat-images/th/12345678.png\n- 附图文件：/Users/a b/.jkcodingagent/chat-images/th/87654321.jpg";
    const expected = [
      {
        type: "user",
        text: "检查截图",
        images: ["chat-image://12345678", "chat-image://87654321"],
      },
    ];
    const initial = createKernelChatState("th");
    const replay = loadKernelTurnItems(initial, [
      {
        id: "msg",
        turnId: "t",
        timestamp: null,
        userMessage: { origin: null, content: [{ inputText: raw }] },
      },
    ]);
    expect(replay.blocks).toMatchObject(expected);
    const live = emit(beginKernelStream(initial), "userMessage", { message: raw });
    expect(emit(live, "userMessage", { message: raw }).blocks).toMatchObject(expected);
    expect(
      emit(live, "userMessage", { message: raw.replace("12345678", "12345679") }).blocks,
    ).toHaveLength(2);
  });

  it.each(["other/12345678.png", "th/invalid.png", "th/12345678.png\n后续正文"])(
    "混入其他会话或非图片行时保留完整用户原文 %s",
    (suffix) => {
      const message = `检查截图\n\n[附加图片路径]\n- 附图文件：/Users/a/.jkcodingagent/chat-images/th/87654321.jpg\n- 附图文件：/Users/a/.jkcodingagent/chat-images/${suffix}`;
      const live = emit(beginKernelStream(createKernelChatState("th")), "userMessage", { message });
      expect(live.blocks).toMatchObject([{ type: "user", text: message, images: [] }]);
    },
  );

  it("回合取消时不会留有执行中工具、子智能体或可交互审批", () => {
    let state = beginKernelStream(createKernelChatState("th"));
    state = emit(state, "toolCallBegin", { callId: "call" });
    state = emit(state, "subagentStarted", { subagentId: "sub" });
    state = emit(state, "userInputRequested", { callId: "approval" });
    state = emit(state, "turnFailed", { cancelled: true });
    expect(state.blocks).toMatchObject([
      { status: "cancelled" },
      { status: "interrupted" },
      { status: "cancelled" },
      { type: "notice" },
    ]);
    expect(state.error).toBeNull();
  });
});
