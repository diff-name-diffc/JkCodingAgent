import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrowserPanelHeader } from "./BrowserPanelHeader";

function buttons(automating: boolean, busy: boolean, stopping = false) {
  const noop = () => {};
  const html = renderToStaticMarkup(
    <BrowserPanelHeader
      statusText={automating ? "自动化运行中（仅观察）" : "ready"}
      connected
      busy={busy}
      automating={automating}
      stopping={stopping}
      hasSession
      canOpenCurrentUrl
      onGoBack={noop}
      onStart={noop}
      onStop={noop}
      onImportProfile={noop}
      onOpenExternal={noop}
    />,
  );
  const tags = [...html.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
  return (title: string) => {
    const tag = tags.find((item) => item.includes(`title="${title}"`));
    expect(tag, `应存在按钮：${title}`).toBeDefined();
    return tag!;
  };
}

const isDisabled = (tag: string) => /\sdisabled(?:=""|(?=\s|>))/.test(tag);

describe("浏览器自动化期间的面板控制", () => {
  it("禁止手动控制，保留停止与外部打开", () => {
    const button = buttons(true, false);
    for (const title of ["返回上一页", "启动浏览器", "导入 Chrome 登录态"]) {
      expect(isDisabled(button(title))).toBe(true);
    }
    expect(isDisabled(button("停止自动化并关闭浏览器"))).toBe(false);
    expect(isDisabled(button("外部浏览器打开"))).toBe(false);
  });

  it("停止请求期间禁止重复停止", () => {
    expect(isDisabled(buttons(true, false, true)("停止自动化并关闭浏览器"))).toBe(true);
  });

  it("自动化结束后恢复手动控制", () => {
    const button = buttons(false, false);
    for (const title of ["返回上一页", "启动浏览器", "导入 Chrome 登录态", "关闭浏览器"]) {
      expect(isDisabled(button(title))).toBe(false);
    }
  });

  it("每个图标按钮都同时提供可访问名称", () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      <BrowserPanelHeader
        statusText="就绪"
        connected
        busy={false}
        automating={false}
        stopping={false}
        hasSession
        canOpenCurrentUrl
        onGoBack={noop}
        onStart={noop}
        onStop={noop}
        onImportProfile={noop}
        onOpenExternal={noop}
        onToggleExpanded={noop}
        onClose={noop}
      />,
    );
    const tags = [...html.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
    expect(tags.length).toBe(7);
    for (const tag of tags) expect(tag).toContain("aria-label=");
  });
});
