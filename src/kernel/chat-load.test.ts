import { describe, expect, it } from "vitest";
import type { KernelTurnItem, KernelUserInputRequested } from "../types/kernel";
import {
  createKernelChatState,
  type AgentBlock,
  type KernelBlock,
  type ToolBlock,
  type UserInputBlock,
} from "./chat-types";
import { findAutoApproveOption, loadKernelTurnItems, reconcilePendingUserInput } from "./chat-load";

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
        turnId: "t1",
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
    // 同 callId 的流式缓存参数优先于回放默认构造
    expect(cmdFail.arguments).toBe('{"command":"echo cached"}');

    const fc = next.blocks[6] as ToolBlock;
    expect(fc.status).toBe("error");
    expect(fc.durationMs).toBe(3000);
  });

  it("回放 userInput 保留缓存的本地请求时间戳", () => {
    const state = createKernelChatState("th-1");
    state.blocks = [userInputBlock("ui-1", "pending", 42_000)];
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

  it("服务端无待处理时清除本地陈旧 pending，无变化时返回原引用", () => {
    const clean = createKernelChatState("th-1");
    expect(reconcilePendingUserInput(clean, null)).toBe(clean);

    const dirty = { ...clean, blocks: [userInputBlock("ui-stale", "pending")] };
    const next = reconcilePendingUserInput(dirty, null);
    const stale = next.blocks[0] as UserInputBlock;
    expect(stale.status).toBe("cancelled");
  });

  it("匹配 callId 时原位更新并重置为 pending，未匹配时追加新卡片", () => {
    const base = createKernelChatState("th-1");
    const withExisting: typeof base = {
      ...base,
      turnId: "t-7",
      blocks: [userInputBlock("ui-1", "cancelled", 999)],
    };
    const updated = reconcilePendingUserInput(withExisting, pending);
    expect(updated.blocks).toHaveLength(1);
    const block = updated.blocks[0] as UserInputBlock;
    expect(block.status).toBe("pending");
    expect(block.question).toBe("新权限问题");
    expect(block.requestedAtMs).toBe(999);

    const appended = reconcilePendingUserInput({ ...base, turnId: null }, pending);
    expect(appended.blocks).toHaveLength(1);
    expect(appended.blocks[0]).toMatchObject({
      type: "userInput",
      callId: "ui-1",
      turnId: "",
      status: "pending",
    });
  });
});

describe("findAutoApproveOption（审批自动放行安全闸门）", () => {
  const opt = (id: string, label: string, recommended = false) => ({
    id,
    label,
    description: null,
    recommended,
  });

  it("绝不选择 recommended 的拒绝项 option_1，优先明确的放行标签", () => {
    const block: KernelBlock = {
      ...userInputBlock("ui-a", "pending"),
      kind: "approval",
      options: [
        opt("option_1", "拒绝执行（推荐）", true),
        opt("option_2", "允许执行本次命令", false),
      ],
    };
    expect(findAutoApproveOption(block)).toEqual({
      id: "option_2",
      label: "允许执行本次命令",
    });
  });

  it("标签不含放行词时回退 option_2（非拒绝），否则 fail-closed 返回 null", () => {
    const byId: KernelBlock = {
      ...userInputBlock("ui-b", "pending"),
      options: [opt("option_1", "拒绝", true), opt("option_2", "继续", false)],
    };
    expect(findAutoApproveOption(byId)?.id).toBe("option_2");

    const allReject: KernelBlock = {
      ...userInputBlock("ui-c", "pending"),
      options: [opt("option_1", "拒绝执行", true), opt("option_2", "拒绝并终止", false)],
    };
    expect(findAutoApproveOption(allReject)).toBeNull();
  });

  it("非 approval 或非 pending 卡片一律返回 null", () => {
    expect(findAutoApproveOption(userInputBlock("ui-d", "answered"))).toBeNull();
    expect(
      findAutoApproveOption({ ...userInputBlock("ui-e", "pending"), kind: "clarification" }),
    ).toBeNull();
  });
});
