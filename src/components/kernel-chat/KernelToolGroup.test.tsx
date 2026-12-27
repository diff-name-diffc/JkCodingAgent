import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ToolBlock, ToolStatus } from "../../kernel/chat-types";
import { KernelToolGroup, ToolSummary } from "./KernelToolGroup";

function render(...statuses: ToolStatus[]) {
  const items = statuses.map<ToolBlock>((status, index) => ({
    id: String(index),
    turnId: "turn",
    type: "tool",
    name: "mcp__docs__Read-File",
    status,
    arguments: "{}",
    output: null,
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
});
