import { describe, it, expect } from "vitest";
import { previewPoint } from "./actions";
describe("网页预览坐标", () => {
  const frame = { width: 1280, height: 800 };
  const box = { width: 320, height: 600, left: 80, top: 20 };
  it("竖屏按等比缩放扣除上下留白", () => {
    expect(previewPoint(frame, box, 80, 220)).toEqual({ x: 0, y: 0 });
    expect(previewPoint(frame, box, 240, 320)).toEqual({ x: 640, y: 400 });
    expect(previewPoint(frame, box, 200, 219)).toBeNull();
    expect(previewPoint(frame, box, 200, 420)).toBeNull();
  });
  it("宽屏扣除左右留白，忽略无画面或隐藏面板", () => {
    const wide = { ...box, width: 800, height: 400 };
    expect(previewPoint(frame, wide, 170, 80)).toEqual({ x: 20, y: 120 });
    expect(previewPoint(frame, wide, 159, 90)).toBeNull();
    expect(previewPoint(frame, { ...box, width: 0 }, 80, 20)).toBeNull();
    expect(previewPoint({ ...frame, height: 0 }, box, 80, 20)).toBeNull();
  });
});
