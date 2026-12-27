import { describe, expect, it } from "vitest";
import { initialNavigation, navigate } from "./navigation";

describe("工作区导航", () => {
  const first = navigate(initialNavigation, { open: "a" });
  const both = navigate(first, { open: "b" });

  it("确认关闭期间打开的新项目仍然处于前台", () => {
    const state = navigate(both, { close: "a" });
    expect(state.opened).toEqual(["b"]);
    expect(state.page).toEqual({ projectId: "b" });
  });

  it("重复切换复用已打开的项目，关闭最后一个项目回到列表", () => {
    const again = navigate(both, { open: "a" });
    expect(again.opened).toBe(both.opened);
    expect(again.page).toEqual(first.page);
    const next = navigate(again, { close: "a" });
    expect(next.page).toEqual(both.page);
    expect(navigate(next, { close: "b" }).page).toBe("projects");
  });

  it("画板按需挂载，后台项目关闭不打断前台页面", () => {
    expect(both.hasCanvas).toBe(false);
    const chat = navigate(navigate(both, "architecture"), "chat");
    expect(navigate(chat, { close: "a" })).toEqual({
      opened: ["b"],
      page: "chat",
      hasCanvas: true,
    });
  });
});
