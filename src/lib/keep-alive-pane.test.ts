import { describe, expect, it } from "vitest";
import {
  KEEP_ALIVE_PANE_CLOSED,
  nextKeepAlivePaneState as next,
  type KeepAlivePaneState,
} from "./keep-alive-pane";

const OPEN: KeepAlivePaneState = { mounted: true, visible: true };
const HIDDEN: KeepAlivePaneState = { mounted: true, visible: false };

describe("nextKeepAlivePaneState", () => {
  it("open / 关闭态 toggle 挂载并显示，重复 open 幂等", () => {
    expect(next(KEEP_ALIVE_PANE_CLOSED, "toggle")).toEqual(OPEN);
    expect(next(KEEP_ALIVE_PANE_CLOSED, "open")).toEqual(OPEN);
    expect(next(OPEN, "open")).toBe(OPEN);
  });

  it("hide 与 toggle 只切换显示而保持挂载", () => {
    expect(next(OPEN, "hide")).toEqual(HIDDEN);
    expect(next(OPEN, "toggle")).toEqual(HIDDEN);
    expect(next(HIDDEN, "toggle")).toEqual(OPEN);
    expect(next(HIDDEN, "hide")).toBe(HIDDEN);
  });

  it("关闭态 hide 不产生「未挂载但隐藏」的空转态", () => {
    expect(next(KEEP_ALIVE_PANE_CLOSED, "hide")).toBe(KEEP_ALIVE_PANE_CLOSED);
  });

  it("terminate 卸载并关闭；重新 open 回到干净打开态", () => {
    expect(next(OPEN, "terminate")).toBe(KEEP_ALIVE_PANE_CLOSED);
    expect(next(HIDDEN, "terminate")).toBe(KEEP_ALIVE_PANE_CLOSED);
    expect(next(next(OPEN, "terminate"), "open")).toEqual(OPEN);
  });

  it("仅按激活态 open/hide 驱动时挂载单调不回退（首页画布保活）", () => {
    let state: KeepAlivePaneState = KEEP_ALIVE_PANE_CLOSED;
    state = next(state, "hide");
    expect(state).toBe(KEEP_ALIVE_PANE_CLOSED);
    for (const active of [true, false, false, true, false]) {
      state = next(state, active ? "open" : "hide");
    }
    expect(state).toEqual(HIDDEN);
  });
});
