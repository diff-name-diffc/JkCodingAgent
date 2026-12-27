import { describe, expect, it } from "vitest";
import { shouldDeferLargeRender, throttleSchedule } from "./use-deferred-content";

describe("shouldDeferLargeRender", () => {
  it("恰好 10_000 字符不降级，超过才降级", () => {
    expect(shouldDeferLargeRender(0)).toBe(false);
    expect(shouldDeferLargeRender(10_000)).toBe(false);
    expect(shouldDeferLargeRender(10_001)).toBe(true);
  });
});

describe("throttleSchedule", () => {
  it("达到节流窗口立即冲刷，窗口内只调度剩余时间（连续 token 流不饿死）", () => {
    expect(throttleSchedule(150)).toBe("immediate");
    expect(throttleSchedule(500)).toBe("immediate");
    expect(throttleSchedule(0)).toBe(150);
    expect(throttleSchedule(100)).toBe(50);
    expect(throttleSchedule(149)).toBe(1);
  });

  it("支持自定义节流窗口", () => {
    expect(throttleSchedule(20, 100)).toBe(80);
    expect(throttleSchedule(100, 100)).toBe("immediate");
  });
});
