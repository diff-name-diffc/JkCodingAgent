import { useState, useCallback } from "react";
import {
  BROWSER_TAB_ID,
  EMPTY_EDITOR_TABS,
  activeTab,
  closeAllTabs,
  closeOtherTabs,
  closeTab,
  closeTabsToRight,
  deleteFileTab,
  fileTabs,
  openBrowserTab,
  openDiffTab,
  openFileTab,
  renameFileTab,
  selectTab,
  type EditorTab,
  type EditorTabsState,
} from "../components/project/main-tabs";
import { selectWorkspacePrefs, useWorkspaceStore } from "../stores/workspace-store";

/**
 * 项目面板状态：终端高度等尺寸偏好由 workspace-store 按工作区持久化；
 * 文件、diff 与浏览器统一走主区标签体系。
 */
export function useProjectPanels(workspaceId: string) {
  const [editorWorkbenchVisible, setEditorWorkbenchVisible] = useState(true);
  // 文件、diff 与浏览器统一标签体系。
  const [editorTabs, setEditorTabs] = useState<EditorTabsState>(EMPTY_EDITOR_TABS);
  const openFiles = fileTabs(editorTabs);
  const activeEditorTab = activeTab(editorTabs);
  const activeFileTabId = activeEditorTab?.kind === "file" ? activeEditorTab.id : null;
  /**
   * 编辑区是否有内容：任何标签（文件/diff/浏览器）都算内容。
   */
  const hasEditorContent = editorTabs.tabs.length > 0;
  const prefs = useWorkspaceStore(selectWorkspacePrefs(workspaceId));
  const terminalHeight = prefs.terminalHeight;
  const setTerminalHeight = useCallback(
    (height: number) =>
      useWorkspaceStore.getState().setPrefs(workspaceId, { terminalHeight: height }),
    [workspaceId],
  );

  const handleFileSelect = useCallback((path: string, name: string) => {
    setEditorWorkbenchVisible(true);
    setEditorTabs((prev) => openFileTab(prev, path, name));
  }, []);

  const handleFileTabSelect = useCallback((tabId: string) => {
    setEditorTabs((prev) => selectTab(prev, tabId));
  }, []);

  const handleFileTabClose = useCallback((tabId: string) => {
    setEditorTabs((prev) => closeTab(prev, tabId));
  }, []);

  const handleCloseOtherFileTabs = useCallback((tabId: string) => {
    setEditorTabs((prev) => closeOtherTabs(prev, tabId));
  }, []);

  const handleCloseTabsToRight = useCallback((tabId: string) => {
    setEditorTabs((prev) => closeTabsToRight(prev, tabId));
  }, []);

  const handleCloseAllFileTabs = useCallback(() => {
    setEditorTabs(closeAllTabs());
  }, []);

  const handleFileTreeRename = useCallback((currentPath: string, nextPath: string) => {
    setEditorTabs((prev) => {
      const renamed = renameFileTab(
        prev,
        currentPath,
        nextPath,
        nextPath.split("/").pop() ?? nextPath,
      );
      return renamed;
    });
  }, []);

  const handleFileTreeDelete = useCallback((deletedPath: string) => {
    setEditorTabs((prev) => deleteFileTab(prev, deletedPath));
  }, []);

  const handleDiffFileSelect = useCallback((filePath: string, staged: boolean, label: string) => {
    setEditorWorkbenchVisible(true);
    setEditorTabs((prev) => openDiffTab(prev, { kind: "file", filePath, staged, label }));
  }, []);

  const handleCommitSelect = useCallback((hash: string, message: string) => {
    setEditorWorkbenchVisible(true);
    setEditorTabs((prev) => openDiffTab(prev, { kind: "commit", hash, message }));
  }, []);

  const handleCommitFileClick = useCallback((hash: string, filePath: string, label: string) => {
    setEditorWorkbenchVisible(true);
    setEditorTabs((prev) => openDiffTab(prev, { kind: "commit-file", hash, filePath, label }));
  }, []);

  const handleCloseActiveDiff = useCallback(() => {
    setEditorTabs((prev) => (prev.activeTabId ? closeTab(prev, prev.activeTabId) : prev));
  }, []);

  /** 打开/激活浏览器预览标签（UI-18，工作区单例）。 */
  const handleOpenBrowserTab = useCallback(() => {
    setEditorWorkbenchVisible(true);
    setEditorTabs((prev) => openBrowserTab(prev));
  }, []);

  /** 关闭浏览器标签 = 隐藏面板；不停进程（browser_stop 只在面板头部/dock 触发）。 */
  const handleCloseBrowserTab = useCallback(() => {
    setEditorTabs((prev) => closeTab(prev, BROWSER_TAB_ID));
  }, []);

  const hideEditorWorkbench = useCallback(() => {
    setEditorWorkbenchVisible(false);
  }, []);

  const showEditorWorkbench = useCallback(() => {
    setEditorWorkbenchVisible(true);
  }, []);

  const clearFileAndDiff = useCallback(() => {
    setEditorTabs(closeAllTabs());
  }, []);

  return {
    editorWorkbenchVisible,
    openFiles,
    activeFileTabId,
    activeEditorTab,
    editorTabs,
    hasEditorContent,
    terminalHeight,
    handleCloseActiveDiff,
    handleFileSelect,
    handleFileTabSelect,
    handleFileTabClose,
    handleCloseOtherFileTabs,
    handleCloseTabsToRight,
    handleCloseAllFileTabs,
    handleFileTreeRename,
    handleFileTreeDelete,
    handleDiffFileSelect,
    handleCommitSelect,
    handleCommitFileClick,
    handleOpenBrowserTab,
    handleCloseBrowserTab,
    hideEditorWorkbench,
    showEditorWorkbench,
    clearFileAndDiff,
    /** 终端高度即时提交（UI-23c 键盘步进 / 双击复位走此通道；拖拽 mouseup 也走此通道）。 */
    commitTerminalHeight: setTerminalHeight,
  };
}
export type { EditorTab, EditorTabsState };
