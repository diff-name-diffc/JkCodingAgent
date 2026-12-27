import { describe, expect, it } from "vitest";
import type { KernelTurnItem, KernelUserInputRequested } from "../types/kernel";
import {
  createKernelChatState,
  type AgentBlock,
  type ToolBlock,
  type UserInputBlock,
} from "./chat-types";
import { loadKernelTurnItems, prependEarlierHistory, reconcilePendingUserInput } from "./chat-load";

function item(id: string, turnId: string, partial: Partial<KernelTurnItem>): KernelTurnItem {
  return { id, turnId, timestamp: null, ...partial };
}

function userInputBlock(callId: string, status: string, requestedAtMs = 555): UserInputBlock {
  return {
    id: `userInput:${callId}`,
    turnId: "t0",
    type: "userInput",
    callId,
    question: "旧问题",
    options: [],
    timeoutMs: 10_000,
    kind: "approval",
    status,
    answer: null,
    selectedOptionId: null,
    automatic: false,
    requestedAtMs,
  };
}

describe("loadKernelTurnItems（GetThread 历史回放）", () => {
  it("回放用户/助手/思考/命令/函数输出并归一状态与归属", () => {
    const state = createKernelChatState("th-1");
    state.blocks = [
      {
        id: "tool:cmd-1",
        turnId: "t2",
        type: "tool",
        callId: "cmd-1",
        name: "shell",
        arguments: '{"command":"echo cached"}',
        output: null,
        status: "running",
        durationMs: null,
        attachments: [],
      },
    ];

    const turns: KernelTurnItem[] = [
      item("i-user", "t1", {
        userMessage: {
          content: [
            { inputText: "第一行" },
            { outputText: "补充段" },
            { inputImageUrl: "chat-image://abcd1234" },
          ],
          origin: { turnId: "t1", requestId: "req-9", kind: "user" },
        },
      }),
      item("i-agent", "t1", { agentMessage: { text: "主回答", subagentId: null } }),
      item("i-sub-agent", "t1", { agentMessage: { text: "子回答", subagentId: "sub-2" } }),
      item("i-r-blank", "t1", { reasoning: { summary: ["  ", ""] } }),
      item("i-r-ok", "t1", { reasoning: { summary: [" ", "真实摘要"] } }),
      item("i-cmd-ok", "t1", {
        commandExecution: {
          callId: "cmd-ok",
          command: "ls",
          aggregatedOutput: "a.txt",
          exitCode: 0,
          subagentId: null,
        },
      }),
      item("i-cmd-fail", "t2", {
        commandExecution: {
          callId: "cmd-1",
          command: "false",
          aggregatedOutput: "err",
          exitCode: 2,
          subagentId: null,
        },
      }),
      item("i-fc", "t2", {
        functionCallOutput: {
          callId: "fc-1",
          name: "ssh_exec",
          output: "timed out",
          success: false,
          status: "timeout",
          durationMs: 3000,
          subagentId: null,
          attachments: [],
        },
      }),
      item("i-comp", "t2", { contextCompaction: true }),
      item("i-sum", "t2", {
        turnSummary: { turnId: "t1", status: "completed", failedToolCalls: 1 },
      }),
    ];

    const next = loadKernelTurnItems(state, turns);
    expect(next.loaded).toBe(true);
    expect(next.needsReload).toBe(false);
    expect(next.turnId).toBe("t2");

    const types = next.blocks.map((b) => b.type);
    // 空白 reasoning 被丢弃，其余 9 项各产生一个块
    expect(types).toEqual([
      "user",
      "agent",
      "agent",
      "reasoning",
      "tool",
      "tool",
      "tool",
      "compaction",
      "turnSummary",
    ]);

    const user = next.blocks[0];
    expect(user.type === "user" ? user.text : "").toBe("第一行\n补充段");
    expect(user.type === "user" ? user.images : []).toEqual(["chat-image://abcd1234"]);
    expect(user.type === "user" ? user.requestId : undefined).toBe("req-9");

    const mainAgent = next.blocks[1] as AgentBlock;
    const subAgent = next.blocks[2] as AgentBlock;
    expect(mainAgent.owner).toBe("main");
    expect(mainAgent.streaming).toBe(false);
    expect(subAgent.owner).toBe("sub-2");
    expect(subAgent.subagentId).toBe("sub-2");

    const reason = next.blocks[3];
    expect(reason.type === "reasoning" ? reason.summary : []).toEqual(["真实摘要"]);

    const cmdOk = next.blocks[4] as ToolBlock;
    expect(cmdOk.status).toBe("success");
    expect(cmdOk.arguments).toBe(JSON.stringify({ command: "ls" }));

    const cmdFail = next.blocks[5] as ToolBlock;
    expect(cmdFail.status).toBe("error");
    // 同回合、同归属、同 callId 的流式缓存参数优先于回放默认构造
    expect(cmdFail.arguments).toBe('{"command":"echo cached"}');

    const fc = next.blocks[6] as ToolBlock;
    expect(fc.status).toBe("error");
    expect(fc.durationMs).toBe(3000);
  });

  it("回放 userInput 保留缓存的本地请求时间戳", () => {
    const state = createKernelChatState("th-1");
    state.blocks = [{ ...userInputBlock("ui-1", "pending", 42_000), turnId: "t9" }];
    const turns = [
      item("i-ui", "t9", {
        userInput: {
          callId: "ui-1",
          question: "选哪个？",
          options: [],
          timeoutMs: 5000,
          answer: null,
          selectedOptionId: null,
          status: "pending",
          kind: "clarification",
        },
      }),
    ];
    const next = loadKernelTurnItems(state, turns);
    const block = next.blocks[0] as UserInputBlock;
    expect(block.requestedAtMs).toBe(42_000);
    expect(block.turnId).toBe("t9");
  });
});

describe("reconcilePendingUserInput", () => {
  const pending: KernelUserInputRequested = {
    callId: "ui-1",
    question: "新权限问题",
    options: [
      { id: "option_1", label: "拒绝", description: null, recommended: true },
      { id: "option_2", label: "允许一次", description: null, recommended: false },
    ],
    timeoutMs: 30_000,
    kind: "approval",
  };

  it("前插的历史审批不会与当前同名审批混淆或复活，保留丢帧标记", () => {
    const active = userInputBlock("ui-1", "pending");
    const current = {
      ...createKernelChatState("th"),
      blocks: [active],
      turnId: active.turnId,
      needsReload: true,
      running: true,
    };
    const next = prependEarlierHistory(current, {
      nextPageToken: null,
      turns: [
        item("old", "older", {
          userInput: { ...pending, status: "pending", answer: null, selectedOptionId: null },
        }),
      ],
    });
    expect(next.blocks).toMatchObject([{ status: "cancelled" }, { status: "pending" }]);
    expect(next.blocks[1]).toBe(active);
    expect(next.blocks[0].id).not.toBe(active.id);
    expect(next.needsReload).toBe(true);
  });

  it("服务端无待处理时清除本地陈旧 pending，无变化时返回原引用", () => {
    const clean = createKernelChatState("th-1");
    expect(reconcilePendingUserInput(clean, null)).toBe(clean);

    const dirty = { ...clean, blocks: [userInputBlock("ui-stale", "pending")] };
    const next = reconcilePendingUserInput(dirty, null);
    const stale = next.blocks[0] as UserInputBlock;
    expect(stale.status).toBe("cancelled");
  });

  it("同回合的 pending 使用查询时的剩余时间，未匹配时追加新卡片", () => {
    const base = createKernelChatState("th-1");
    const withExisting: typeof base = {
      ...base,
      turnId: "t0",
      blocks: [userInputBlock("ui-1", "pending", 999)],
    };
    const now = Date.now();
    const updated = reconcilePendingUserInput(withExisting, pending);
    expect(updated.blocks).toHaveLength(1);
    const block = updated.blocks[0] as UserInputBlock;
    expect(block.status).toBe("pending");
    expect(block.question).toBe("新权限问题");
    expect(block.requestedAtMs).toBeGreaterThanOrEqual(now);
    expect(block.timeoutMs).toBe(30_000);

    const appended = reconcilePendingUserInput({ ...base, turnId: null }, pending);
    expect(appended.blocks).toHaveLength(1);
    expect(appended.blocks[0]).toMatchObject({
      type: "userInput",
      callId: "ui-1",
      turnId: "",
      status: "pending",
    });
  });

  it("新请求不会覆盖历史同名审批，服务端未列出的陈旧 pending 一并清理", () => {
    const base = createKernelChatState("th-1");
    base.turnId = "t-7";
    base.blocks = [userInputBlock("ui-1", "answered"), userInputBlock("stale", "pending")];
    const next = reconcilePendingUserInput(base, pending);
    expect(next.blocks).toMatchObject([
      { turnId: "t0", status: "answered" },
      { turnId: "t0", status: "cancelled" },
      { turnId: "t-7", status: "pending" },
    ]);
    expect(new Set(next.blocks.map((b) => b.id)).size).toBe(3);
  });
});
