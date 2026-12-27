import { afterEach, describe, expect, it, vi } from "vitest";
import { formatRelativeTime, getGitStatusLabel } from "./format";

afterEach(() => {
  vi.useRealTimers();
});

describe("formatRelativeTime", () => {
  it("按分钟/小时/天阶梯格式化，7 天后显示日期，非法时间返回空串", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));
    expect(formatRelativeTime("not-a-date")).toBe("");
    expect(formatRelativeTime("2026-12-24T11:59:30Z")).toBe("刚刚");
    expect(formatRelativeTime("2026-12-24T11:30:00Z")).toBe("30 分钟前");
    expect(formatRelativeTime("2026-12-24T09:00:00Z")).toBe("3 小时前");
    expect(formatRelativeTime("2026-12-22T12:00:00Z")).toBe("2 天前");
    expect(formatRelativeTime("2026-12-10T12:00:00Z")).toBe("12/10");
  });
});

describe("getGitStatusLabel", () => {
  it("仅转换 ? → U、U → !，其余状态原样保留", () => {
    expect(["A", "D", "M", "R", "?", "U"].map(getGitStatusLabel)).toEqual([
      "A",
      "D",
      "M",
      "R",
      "U",
      "!",
    ]);
  });
});
