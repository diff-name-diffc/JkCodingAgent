import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ToolBlock, ToolStatus } from "../../kernel/chat-types";
import { KernelToolGroup, ToolSummary } from "./KernelToolGroup";
import { formatToolCopyText } from "./tool-copy";

function render(...statuses: ToolStatus[]) {
  const items = statuses.map<ToolBlock>((status, index) => ({
    id: String(index),
    turnId: "turn",
    type: "tool",
    name: "mcp__docs__Read-File",
    status,
    arguments: '{"server_id":"server-3"}',
    output: status === "error" ? "error: 工具执行超时 (3600000ms)" : null,
    callId: String(index),
    durationMs: status === "running" ? null : 180,
    attachments: [],
  }));
  return renderToStaticMarkup(
    <>
      <ToolSummary items={items} />
      <KernelToolGroup threadId="thread" items={items} />
    </>,
  );
}

describe("工具活动摘要", () => {
  it("没有调用时不显示，全部成功才显示已完成", () => {
    expect(render()).toBe("");
    expect(render("success", "success")).toContain("已完成");
  });
  it("独立统计执行中、失败、取消和未知，保留失败耗时与原工具名", () => {
    const html = render("running", "cancelled", "unknown", "error", "error", "success");
    expect(html).not.toContain("已完成");
    for (const label of ["1 执行中", "1 已取消", "1 结果未知", "2 失败", "Read-File"])
      expect(html).toContain(label);
    expect(render("error")).toContain("180ms");
  });
  it("后台 shell 会话存活（interactive）不误报为会话运行中，摘要按已完成的工具调用统计", () => {
    const html = render("interactive", "success", "interactive");
    expect(html).not.toContain("会话运行中");
    expect(html).toContain("已完成");
    expect(html).toContain("后台进程未退出");
    expect(html).not.toContain("text-primary");
  });
  it("仅失败工具卡片右上角显示复制按钮", () => {
    const html = render("error", "success", "running");
    const matches = html.match(/aria-label="复制工具调用与响应信息"/g) ?? [];
    expect(matches).toHaveLength(1);
    expect(render("running", "success")).not.toContain("复制工具调用与响应信息");
  });
});

describe("formatToolCopyText", () => {
  it("包含工具名、状态、耗时、调用参数和响应输出", () => {
    const tool: ToolBlock = {
      id: "1",
      turnId: "turn",
      type: "tool",
      callId: "call-1",
      name: "mcp__jk-tools__ssh_exec",
      arguments: '{"server_id":"server-3","command":"ss -lntp"}',
      output: "error: 工具执行超时 (3600000ms)",
      status: "error",
      durationMs: 3600000,
      attachments: [],
    };
    const text = formatToolCopyText(tool, "thread-1");
    expect(text).toContain("工具名称: mcp__jk-tools__ssh_exec");
    expect(text).toContain("状态: 失败");
    expect(text).toContain("耗时: 3600.0s (3600000ms)");
    expect(text).toContain('{"server_id":"server-3","command":"ss -lntp"}');
    expect(text).toContain("error: 工具执行超时 (3600000ms)");
    expect(formatToolCopyText({ ...tool, output: null, durationMs: null }, "t")).toContain(
      "响应输出:\n(未记录响应输出)",
    );
  });
});
