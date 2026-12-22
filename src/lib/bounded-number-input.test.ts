import { describe, expect, it } from "vitest";

import { parseBoundedNumberInput } from "./bounded-number-input";

describe("parseBoundedNumberInput", () => {
  it("空白与非有限数值返回 null", () => {
    expect(parseBoundedNumberInput("", 1)).toBeNull();
    expect(parseBoundedNumberInput("  ", 1)).toBeNull();
    expect(parseBoundedNumberInput("abc", 1)).toBeNull();
    expect(parseBoundedNumberInput("Infinity", 1)).toBeNull();
  });

  it("越界值返回 null（低于下界 / 超过上界）", () => {
    expect(parseBoundedNumberInput("0", 1)).toBeNull();
    expect(parseBoundedNumberInput("1.2", 0, 1)).toBeNull();
  });

  it("边界与区间内数值原样返回", () => {
    expect(parseBoundedNumberInput("0.6", 0, 1)).toBe(0.6);
    expect(parseBoundedNumberInput("1", 0, 1)).toBe(1);
    expect(parseBoundedNumberInput("30", 1)).toBe(30);
  });
});
