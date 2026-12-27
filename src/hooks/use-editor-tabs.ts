import { useCallback, useState } from "react";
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
  type OpenDiff,
} from "../components/project/main-tabs";
import { fileName } from "../utils/filePaths";

export function useEditorTabs(reveal: () => void) {
  const [state, setTabs] = useState(EMPTY_EDITOR_TABS);
  const handleOpenBrowserTab = useCallback(() => {
    setTabs((prev) => openBrowserTab(prev));
    reveal();
  }, [reveal]);

  function showDiff(diff: OpenDiff) {
    setTabs((prev) => openDiffTab(prev, diff));
    reveal();
  }

  return {
    activeEditorTab: activeTab(state),
    hasEditorContent: state.tabs.length > 0,
    fileTree: {
      onFileSelect: (path: string, name: string) => {
        setTabs((prev) => openFileTab(prev, path, name));
        reveal();
      },
      onFileRename: (path: string, next: string) =>
        setTabs((prev) => renameFileTab(prev, path, next, fileName(next))),
      onFileDelete: (path: string) => setTabs((prev) => deleteFileTab(prev, path)),
      openFilePaths: fileTabs(state).map((tab) => tab.path),
    },
    fileViewer: {
      ...state,
      onSelectTab: (id: string) => setTabs((prev) => selectTab(prev, id)),
      onCloseTab: (id: string) => setTabs((prev) => closeTab(prev, id)),
      onCloseOtherTabs: (id: string) => setTabs((prev) => closeOtherTabs(prev, id)),
      onCloseTabsToRight: (id: string) => setTabs((prev) => closeTabsToRight(prev, id)),
      onCloseAllTabs: () => setTabs(closeAllTabs()),
    },
    handleDiffFileSelect: (filePath: string, staged: boolean, label: string) =>
      showDiff({ kind: "file", filePath, staged, label }),
    handleCommitSelect: (hash: string, message: string) =>
      showDiff({ kind: "commit", hash, message }),
    handleCommitFileClick: (hash: string, filePath: string, label: string) =>
      showDiff({ kind: "commit-file", hash, filePath, label }),
    handleOpenBrowserTab,
    handleCloseBrowserTab: () => setTabs((prev) => closeTab(prev, BROWSER_TAB_ID)),
  };
}
