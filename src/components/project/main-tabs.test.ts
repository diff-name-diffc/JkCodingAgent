import { describe, expect, it } from "vitest";
import {
  BROWSER_TAB_ID,
  EMPTY_EDITOR_TABS,
  closeAllTabs,
  closeOtherTabs,
  closeTab,
  closeTabsToRight,
  deleteFileTab,
  diffTabId,
  fileTabId,
  fileTabs,
  openBrowserTab,
  openDiffTab,
  openFileTab,
  renameFileTab,
  selectTab,
  type OpenDiff,
} from "./main-tabs";

const diffFile = (path: string, staged = false): OpenDiff => ({
  kind: "file",
  filePath: path,
  staged,
  label: path,
});

describe("main-tabs 打开/激活", () => {
  it("同路径文件标签只激活不重复", () => {
    const s1 = openFileTab(EMPTY_EDITOR_TABS, "/a.ts", "a.ts");
    const s2 = openFileTab(s1, "/a.ts", "a.ts");
    expect(s2.tabs).toHaveLength(1);
    expect(s2.activeTabId).toBe(fileTabId("/a.ts"));
  });

  it("diff 与文件标签共存，diff 判别内容相同仅激活", () => {
    const s1 = openFileTab(EMPTY_EDITOR_TABS, "/a.ts", "a.ts");
    const s2 = openDiffTab(s1, diffFile("/b.ts"));
    const s3 = openDiffTab(s2, diffFile("/b.ts"));
    expect(s3.tabs).toHaveLength(2);
    expect(s3.activeTabId).toBe(diffTabId(diffFile("/b.ts")));
    expect(fileTabs(s3)).toHaveLength(1);
  });
});

describe("main-tabs 关闭回退", () => {
  it("关闭活动标签回退右侧邻居，越界取末位", () => {
    let s = EMPTY_EDITOR_TABS;
    s = openFileTab(s, "/a.ts", "a.ts");
    s = openFileTab(s, "/b.ts", "b.ts");
    s = openFileTab(s, "/c.ts", "c.ts");
    const after = closeTab(selectTab(s, fileTabId("/a.ts")), fileTabId("/a.ts"));
    expect(after.activeTabId).toBe(fileTabId("/b.ts"));
    const last = closeTab(selectTab(s, fileTabId("/c.ts")), fileTabId("/c.ts"));
    expect(last.activeTabId).toBe(fileTabId("/b.ts"));
  });

  it("关其他/关右侧/关全部", () => {
    let s = EMPTY_EDITOR_TABS;
    s = openFileTab(s, "/a.ts", "a.ts");
    s = openFileTab(s, "/b.ts", "b.ts");
    s = openDiffTab(s, diffFile("/c.ts"));
    expect(closeOtherTabs(s, fileTabId("/a.ts")).tabs).toHaveLength(1);
    expect(closeTabsToRight(s, fileTabId("/a.ts")).tabs.map((t) => t.id)).toEqual([
      fileTabId("/a.ts"),
    ]);
    expect(closeAllTabs()).toEqual(EMPTY_EDITOR_TABS);
  });
});

describe("main-tabs 文件树同步", () => {
  it("重命名更新文件标签与文件 diff 标签", () => {
    let s = openFileTab(EMPTY_EDITOR_TABS, "/old.ts", "old.ts");
    s = openDiffTab(s, diffFile("/old.ts"));
    const renamed = renameFileTab(s, "/old.ts", "/new.ts", "new.ts");
    expect(renamed.tabs.map((t) => t.id)).toEqual([
      fileTabId("/new.ts"),
      diffTabId(diffFile("/new.ts")),
    ]);
  });

  it("删除移除文件标签与关联 diff 标签并修正活动项", () => {
    let s = openFileTab(EMPTY_EDITOR_TABS, "/a.ts", "a.ts");
    s = openDiffTab(s, diffFile("/a.ts"));
    s = openFileTab(s, "/b.ts", "b.ts");
    const after = deleteFileTab(s, "/a.ts");
    expect(after.tabs.map((t) => t.id)).toEqual([fileTabId("/b.ts")]);
    expect(after.activeTabId).toBe(fileTabId("/b.ts"));
  });
});

describe("main-tabs 浏览器标签", () => {
  it("工作区单例：id 恒为 browser，重复打开幂等激活", () => {
    const s1 = openBrowserTab(EMPTY_EDITOR_TABS);
    expect(s1.tabs).toHaveLength(1);
    expect(s1.tabs[0]).toEqual({ id: BROWSER_TAB_ID, kind: "browser", title: "浏览器" });
    expect(s1.activeTabId).toBe(BROWSER_TAB_ID);
    const s2 = openFileTab(s1, "/a.ts", "a.ts");
    const s3 = openBrowserTab(s2);
    expect(s3.tabs).toHaveLength(2);
    expect(s3.activeTabId).toBe(BROWSER_TAB_ID);
    expect(openBrowserTab(s3)).toBe(s3);
  });

  it("与文件/diff 标签混合：关闭回退与 closeOther 语义一致", () => {
    let s = openFileTab(EMPTY_EDITOR_TABS, "/a.ts", "a.ts");
    s = openDiffTab(s, diffFile("/b.ts"));
    s = openBrowserTab(s);
    const closed = closeTab(s, BROWSER_TAB_ID);
    expect(closed.tabs.map((t) => t.id)).toEqual([
      fileTabId("/a.ts"),
      diffTabId(diffFile("/b.ts")),
    ]);
    const afterDiffClose = closeTab(s, diffTabId(diffFile("/b.ts")));
    expect(afterDiffClose.activeTabId).toBe(BROWSER_TAB_ID);
    expect(closeOtherTabs(s, BROWSER_TAB_ID).tabs).toHaveLength(1);
    expect(closeTabsToRight(s, diffTabId(diffFile("/b.ts"))).tabs.map((t) => t.id)).toEqual([
      fileTabId("/a.ts"),
      diffTabId(diffFile("/b.ts")),
    ]);
  });

  it("文件重命名/删除不触碰浏览器标签", () => {
    let s = openFileTab(EMPTY_EDITOR_TABS, "/old.ts", "old.ts");
    s = openBrowserTab(s);
    const renamed = renameFileTab(s, "/old.ts", "/new.ts", "new.ts");
    expect(renamed.tabs.some((t) => t.id === BROWSER_TAB_ID)).toBe(true);
    const deleted = deleteFileTab(renamed, "/new.ts");
    expect(deleted.tabs.map((t) => t.id)).toEqual([BROWSER_TAB_ID]);
  });

  it("closeAll 清空浏览器标签", () => {
    const s = openBrowserTab(EMPTY_EDITOR_TABS);
    expect(closeAllTabs()).toEqual(EMPTY_EDITOR_TABS);
    expect(closeTab(s, BROWSER_TAB_ID)).toEqual(EMPTY_EDITOR_TABS);
  });
});
