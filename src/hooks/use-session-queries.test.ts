import { describe, expect, it } from "vitest";
import type { KernelThreadSummary } from "../types";
import { sessionKey, sessionRows } from "./use-session-queries";

function thread(id: string, title = id, categoryId = "tech"): KernelThreadSummary {
  return {
    threadId: id,
    title,
    categoryId,
    kind: "chat",
    projectId: null,
    customTitle: null,
    running: false,
    updatedAt: "",
    createdAt: "",
    cwd: "",
    firstUserMessage: null,
    archived: false,
    compressed: false,
  };
}
describe("会话列表", () => {
  it("列表和搜索共用转换，重叠页保留新记录和原有顺序", () => {
    const pages = [
      { threads: [thread("a", "新标题"), thread("b")] },
      { threads: [thread("a", "旧标题"), thread("c")] },
    ];
    const rows = sessionRows(pages);
    expect(rows.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(rows[0]).toMatchObject({ title: "新标题", category: "tech", isRunning: false });
  });
  it("画板会话不能混入普通会话，未分类仍可见", () => {
    const rows = sessionRows([
      {
        threads: [
          thread("a", "普通", ""),
          thread("b", "旧画板", "arch-design"),
          { ...thread("c"), kind: "architecture" },
        ],
      },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["a"]);
  });
  it("项目和聊天按 id 隔离缓存", () => {
    expect(sessionKey("p1")).not.toEqual(sessionKey("p2"));
    expect(sessionKey()).not.toEqual(sessionKey("chat"));
  });
});
