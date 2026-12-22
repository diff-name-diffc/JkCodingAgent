import { describe, expect, it } from "vitest";
import type { DispatcherMessage } from "../../types";
import type { AssistantMessageDisplayItem, MessageDisplayItem } from "./message-projection";
import type { ToolActivityItem } from "../dispatcher-chat/tool-activity";
import {
  collectFailedToolActivities,
  formatFailedToolBlock,
  formatFailedToolReport,
  failedToolCopyToast,
} from "./failed-tool-copy";

function assistantItem(id: string, tools: ToolActivityItem[]): AssistantMessageDisplayItem {
  return {
    kind: "assistant",
    id,
    segments: [],
    tools,
    thinking: null,
    showAvatar: true,
    persistedMessageIds: [],
    persistedThinkingMessageIds: [],
  };
}

function tool(overrides: Partial<ToolActivityItem> & Pick<ToolActivityItem, "id" | "name">) {
  return { status: "success" as const, ...overrides };
}

function userItem(id: string): MessageDisplayItem {
  const message: DispatcherMessage = {
    id,
    workspaceId: "s1",
    role: "user",
    segments: [],
    content: "hi",
    createdAt: "",
  };
  return { kind: "user", id, message };
}

const failedWriteFile: ToolActivityItem = {
  id: "call-1",
  name: "write_file",
  status: "error",
  durationMs: 1200,
  input: '{"path":"/tmp/x"}',
  output: "权限不足",
  errorText: "错误：权限不足",
};

describe("失败工具调用收集", () => {
  it("只挑出错误态工具，保持出现顺序并跨消息行汇总", () => {
    const items: MessageDisplayItem[] = [
      userItem("u1"),
      assistantItem("a1", [
        tool({ id: "call-1", name: "read_file", status: "success" }),
        failedWriteFile,
        tool({ id: "call-3", name: "exec", status: "running" }),
        tool({ id: "call-4", name: "edit_file", status: "error", planned: true }),
      ]),
      assistantItem("a2", [tool({ id: "call-5", name: "grep", status: "error" })]),
    ];

    expect(collectFailedToolActivities(items).map((entry) => entry.id)).toEqual([
      "call-1",
      "call-5",
    ]);
  });

  it("没有失败工具时返回空数组（调用方据此提示）", () => {
    expect(collectFailedToolActivities([])).toEqual([]);
    expect(
      collectFailedToolActivities([
        assistantItem("a1", [tool({ id: "call-1", name: "read_file", status: "running" })]),
      ]),
    ).toEqual([]);
  });
});

describe("失败工具报告格式", () => {
  it("逐项导出名称（含调用 ID）/入参/出参，JSON 入参美化", () => {
    const report = formatFailedToolReport([failedWriteFile]);
    expect(report).toBe(
      [
        "工具调用失败详情（共 1 项）",
        "",
        "write_file（调用 ID：call-1） · 失败 · 1.2s",
        "入参：",
        '{\n  "path": "/tmp/x"\n}',
        "出参：",
        "权限不足",
      ].join("\n"),
    );
  });

  it("错误信息只在与出参不同源时补一段（前缀/空白差异视为同源）", () => {
    const sameFact = formatFailedToolReport([
      {
        id: "c",
        name: "exec",
        status: "error",
        output: "  权限不足 ",
        errorText: "错误：权限不足",
      },
    ]);
    expect(sameFact).toContain("出参：\n  权限不足 ");
    expect(sameFact).not.toContain("错误：\n");

    const extraInfo = formatFailedToolReport([
      {
        id: "c",
        name: "exec",
        status: "error",
        output: "exit code 1",
        errorText: "错误：命令失败",
      },
    ]);
    expect(extraInfo).toContain("出参：\nexit code 1");
    // 错误串自带前缀时不叠「错误：」标签（避免「错误：/错误：xxx」两层）。
    expect(extraInfo).toContain("\n错误：命令失败");
    expect(extraInfo).not.toContain("错误：\n错误：");
  });

  it("缺失字段显式标注（入参/出参都为空也不留空白块）", () => {
    const report = formatFailedToolReport([{ id: "c", name: "glob", status: "error" }]);
    expect(report).toContain("入参：\n（无）");
    expect(report).toContain("出参：\n（无）");
  });

  it("多个工具按序号分段；单字段超限截断并标注原长", () => {
    const report = formatFailedToolReport(
      [
        { id: "c1", name: "exec", status: "error", input: "abcdefghij" },
        { id: "c2", name: "grep", status: "error" },
      ],
      { maxFieldChars: 5 },
    );
    expect(report.startsWith("工具调用失败详情（共 2 项）")).toBe(true);
    expect(report).toContain("[1/2] exec（调用 ID：c1） · 失败");
    expect(report).toContain("[2/2] grep（调用 ID：c2） · 失败");
    expect(report).toContain("abcde\n…（已截断，原文 10 字符）");
  });

  it("maxFieldChars <= 0 表示不截断（承诺与实现一致）", () => {
    const longInput = "x".repeat(80);
    const report = formatFailedToolReport(
      [{ id: "c", name: "exec", status: "error", input: longInput }],
      { maxFieldChars: 0 },
    );
    expect(report).toContain(longInput);
  });

  it("整包超预算时按项截断并标注剩余项数；maxTotalChars=0 不限制", () => {
    const tools: ToolActivityItem[] = [
      { id: "c1", name: "exec", status: "error" },
      { id: "c2", name: "grep", status: "error" },
    ];
    const capped = formatFailedToolReport(tools, { maxTotalChars: 70 });
    expect(capped).toContain("[1/2] exec");
    expect(capped).not.toContain("[2/2] grep");
    expect(capped).toContain("另有 1 项未包含");

    const uncapped = formatFailedToolReport(tools, { maxTotalChars: 0 });
    expect(uncapped).toContain("[2/2] grep");
    expect(uncapped).not.toContain("报告已截断");
  });

  it("无失败工具时报告为空串；单块可独立复用", () => {
    expect(formatFailedToolReport([])).toBe("");
    expect(formatFailedToolBlock(failedWriteFile)).toContain(
      "write_file（调用 ID：call-1） · 失败 · 1.2s",
    );
  });

  it("同输入恒等输出（不带时间戳等环境变量）", () => {
    expect(formatFailedToolReport([failedWriteFile])).toBe(
      formatFailedToolReport([failedWriteFile]),
    );
  });
});

describe("复制结果提示", () => {
  it("有失败工具提示数量，无失败工具提示空态", () => {
    expect(failedToolCopyToast(3)).toEqual({
      kind: "success",
      message: "已复制 3 个失败工具调用（名称 / 入参 / 出参）",
    });
    expect(failedToolCopyToast(0)).toEqual({
      kind: "warning",
      message: "当前会话没有失败的工具调用",
    });
  });
});
