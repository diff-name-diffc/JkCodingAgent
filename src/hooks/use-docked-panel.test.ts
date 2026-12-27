import { describe, expect, it } from "vitest";
import { dockedLayout } from "./use-docked-panel";

describe("右侧面板", () => {
  it("浏览器按主区宽度分配空间，画板助手默认宽度固定", () => {
    expect(dockedLayout("browser", 1600, null).value).toBe(640);
    expect(dockedLayout("assistant", 1920, null).value).toBe(360);
  });
  it("放不下两栏时切换单栏，边界不挤压主区", () => {
    expect(dockedLayout("browser", 879, null).compact).toBe(true);
    expect(dockedLayout("browser", 880, 900)).toMatchObject({ compact: false, value: 420 });
    expect(dockedLayout("assistant", 839, 360).compact).toBe(true);
    expect(dockedLayout("assistant", 840, null)).toMatchObject({ compact: false, value: 320 });
  });
  it("钳制历史偏好宽度并在空间恢复时复原", () => {
    expect(dockedLayout("assistant", 1600, 1300).value).toBe(960);
    expect(dockedLayout("browser", 1000, 700).value).toBe(540);
    expect(dockedLayout("browser", 1680, 700).value).toBe(700);
    expect(dockedLayout("browser", 1600, -1).value).toBe(420);
  });
});
