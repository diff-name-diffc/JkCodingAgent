import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrowserPanelHeader } from "./BrowserPanelHeader";

function renderButtons(busy: boolean, stopping = false) {
  const noop = () => {};
  const html = renderToStaticMarkup(
    <BrowserPanelHeader
      url="https://example.com"
      statusText="就绪"
      connected
      busy={busy}
      stopping={stopping}
      hasSession
      canOpenCurrentUrl
      onGoBack={noop}
      onReload={noop}
      onNavigate={noop}
      onStart={noop}
      onStop={noop}
      onImportProfile={noop}
      onOpenExternal={noop}
      onToggleExpanded={noop}
      onClose={noop}
    />,
  );
  const tags = [...html.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
  return {
    tags,
    button: (title: string) => tags.find((item) => item.includes(`title="${title}"`)) ?? "",
  };
}

const isDisabled = (tag: string) => /\sdisabled(?:=""|(?=\s|>))/.test(tag);

describe("BrowserPanelHeader", () => {
  it("按本地请求状态禁用重复操作，停止期间保留可访问的关闭与外部打开入口", () => {
    const idle = renderButtons(false);
    for (const title of [
      "返回上一页",
      "刷新页面",
      "打开该地址",
      "启动浏览器",
      "导入 Chrome 登录态",
      "关闭浏览器",
    ]) {
      expect(isDisabled(idle.button(title))).toBe(false);
    }
    expect(idle.button("关闭浏览器")).toContain('title="关闭浏览器"');

    const busy = renderButtons(true);
    for (const title of [
      "返回上一页",
      "刷新页面",
      "打开该地址",
      "启动浏览器",
      "关闭浏览器",
      "导入 Chrome 登录态",
    ]) {
      expect(isDisabled(busy.button(title))).toBe(true);
    }
    expect(isDisabled(busy.button("外部浏览器打开"))).toBe(false);

    expect(isDisabled(renderButtons(false, true).button("关闭浏览器"))).toBe(true);
  });

  it("每个图标按钮都提供可访问名称", () => {
    const { tags } = renderButtons(false);
    expect(tags).toHaveLength(9);
    for (const tag of tags) expect(tag).toContain("aria-label=");
  });
});
