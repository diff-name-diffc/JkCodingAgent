import { describe, expect, it } from "vitest";
import type { AhaSettingsV2 } from "../../../types";
import policySource from "../../../../src-tauri/src/agent/tool_policy.rs?raw";
import { patchToolTimeouts, timeoutFieldValue, TOOL_TIMEOUT_FIELD_DEFS } from "./tool-timeouts";

function settingsWith(toolTimeouts?: AhaSettingsV2["toolTimeouts"]): AhaSettingsV2 {
  return { toolTimeouts } as AhaSettingsV2;
}

describe("patchToolTimeouts", () => {
  it("设置与清除字段互为逆操作", () => {
    const base = settingsWith();
    const set = patchToolTimeouts(base, "generateImageSecs", 180);
    expect(timeoutFieldValue(set, "generateImageSecs")).toBe(180);
    const cleared = patchToolTimeouts(set, "generateImageSecs", undefined);
    expect(timeoutFieldValue(cleared, "generateImageSecs")).toBeUndefined();
  });

  it("清除最后一个键后保留空对象（section 形态稳定）", () => {
    const only = settingsWith({ fetchImageSecs: 90 });
    const cleared = patchToolTimeouts(only, "fetchImageSecs", undefined);
    expect(cleared.toolTimeouts).toEqual({});
  });

  it("更新一个键不影响其它键", () => {
    const base = settingsWith({ generateImageSecs: 120, editImageSecs: 150 });
    const next = patchToolTimeouts(base, "editImageSecs", 200);
    expect(timeoutFieldValue(next, "generateImageSecs")).toBe(120);
    expect(timeoutFieldValue(next, "editImageSecs")).toBe(200);
  });
});

describe("TOOL_TIMEOUT_FIELD_DEFS", () => {
  it("键唯一、区间合法且默认值落在区间内", () => {
    const keys = TOOL_TIMEOUT_FIELD_DEFS.map((def) => def.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const def of TOOL_TIMEOUT_FIELD_DEFS) {
      expect(def.min).toBeGreaterThan(0);
      expect(def.max).toBeGreaterThan(def.min);
      expect(def.defaultSecs).toBeGreaterThanOrEqual(def.min);
      expect(def.defaultSecs).toBeLessThanOrEqual(def.max);
    }
  });

  it("区间与默认值与 Rust tool_policy.rs 常量组一致（双端同步守护）", () => {
    const range = (name: string) => {
      const match = policySource.match(
        new RegExp(`${name}\\s*:\\s*\\(u64,\\s*u64\\)\\s*=\\s*\\((\\d+),\\s*(\\d+)\\)`),
      );
      expect(match, `未找到 Rust 常量 ${name}`).not.toBeNull();
      return [Number(match![1]), Number(match![2])] as const;
    };
    const secs = (name: string) => {
      const match = policySource.match(new RegExp(`${name}\\s*:\\s*u64\\s*=\\s*(\\d+)`));
      expect(match, `未找到 Rust 常量 ${name}`).not.toBeNull();
      return Number(match![1]);
    };
    const imageRange = range("IMAGE_TOOL_CALL_TIMEOUT_RANGE");
    const fetchRange = range("FETCH_IMAGE_CALL_TIMEOUT_RANGE");
    const imageDefault = secs("IMAGE_TOOL_TIMEOUT_SECS");
    expect([
      imageRange,
      fetchRange,
      [secs("DEFAULT_TOOL_TIMEOUT_SECS")],
      imageDefault,
      secs("FETCH_IMAGE_TIMEOUT_SECS"),
    ]).toEqual([[30, 300], [10, 300], [60], 120, 30]);
    expect(
      TOOL_TIMEOUT_FIELD_DEFS.map((def) => [def.key, def.min, def.max, def.defaultSecs]),
    ).toEqual([
      ["generateImageSecs", ...imageRange, imageDefault],
      ["editImageSecs", ...imageRange, imageDefault],
      ["fetchImageSecs", ...fetchRange, secs("FETCH_IMAGE_TIMEOUT_SECS")],
    ]);
  });
});
