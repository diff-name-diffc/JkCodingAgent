import { it, expect } from "vitest";
import { changeRows } from "./changes";

it("同一文件可同时有两类差异，文件总数只计一次", () => {
  const staged = { path: "a", status: "A", staged: true };
  const working = { path: "a", status: "M", staged: false };
  const untracked = { path: "b", status: "?", staged: false };
  expect(changeRows([working, untracked, staged], new Set(["已暂存"]))).toEqual({
    rows: [
      { label: "已暂存", files: [staged] },
      { label: "未暂存", files: [working] },
      working,
      { label: "未跟踪", files: [untracked] },
      untracked,
    ],
    staged: 1,
    total: 2,
  });
});
