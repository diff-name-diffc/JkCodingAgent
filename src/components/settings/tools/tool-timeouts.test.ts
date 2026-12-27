import { describe, expect, it } from "vitest";
import type { AhaSettingsV2 } from "../../../types";
import type { AgentToolInfo } from "../../../types";
import { patchToolTimeouts, timeoutFields } from "./tool-timeouts";

function settingsWith(toolTimeouts?: AhaSettingsV2["toolTimeouts"]): AhaSettingsV2 {
  return { toolTimeouts } as AhaSettingsV2;
}

describe("patchToolTimeouts", () => {
  it("设置与清除字段互为逆操作", () => {
    const base = settingsWith();
    const set = patchToolTimeouts(base, "generateImageSecs", 180);
    expect(set.toolTimeouts.generateImageSecs).toBe(180);
    const cleared = patchToolTimeouts(set, "generateImageSecs", undefined);
    expect(cleared.toolTimeouts.generateImageSecs).toBeUndefined();
  });

  it("清除最后一个键后保留空对象（section 形态稳定）", () => {
    const only = settingsWith({ fetchImageSecs: 90 });
    const cleared = patchToolTimeouts(only, "fetchImageSecs", undefined);
    expect(cleared.toolTimeouts).toEqual({});
  });

  it("更新一个键不影响其它键", () => {
    const base = settingsWith({ generateImageSecs: 120, editImageSecs: 150 });
    const next = patchToolTimeouts(base, "editImageSecs", 200);
    expect(next.toolTimeouts.generateImageSecs).toBe(120);
    expect(next.toolTimeouts.editImageSecs).toBe(200);
  });
});

describe("图片工具策略", () => {
  const catalog: AgentToolInfo[] = ["fetch_image", "generate_image", "edit_image"].map(
    (name, i) => ({
      name,
      group: "media",
      description: "",
      timeout: { min: 10 + i, defaultSecs: 20 + i, max: 30 + i },
    }),
  );
  it("按工具名将宿主范围和默认值映射到正确的配置字段", () => {
    expect(
      timeoutFields(catalog).map(({ key, min, max, defaultSecs }) => [key, min, defaultSecs, max]),
    ).toEqual([
      ["generateImageSecs", 11, 21, 31],
      ["editImageSecs", 12, 22, 32],
      ["fetchImageSecs", 10, 20, 30],
    ]);
  });
  it("缺失策略或存在非法边界时明确指出对应工具", () => {
    expect(() => timeoutFields(catalog.slice(1))).toThrow("fetch_image");
    for (const timeout of [
      undefined,
      { min: 0, max: 20, defaultSecs: 10 },
      { min: 1, max: 5, defaultSecs: 6 },
      { min: 1, max: 10, defaultSecs: 1.5 },
    ]) {
      expect(() => timeoutFields([{ ...catalog[0], timeout }, ...catalog.slice(1)])).toThrow(
        "fetch_image",
      );
    }
  });
});
