import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import type { Project } from "../types";
import { SessionPanel } from "./SessionPanel";
import { PanelLeftOpen } from "lucide-react";
import { AppRail } from "./shell/AppRail";
import { ContextNav, type ContextNavTab } from "./shell/ContextNav";
import { StatusDockBar } from "./shell/StatusDockBar";
import { ErrorBoundary } from "./ErrorBoundary";
import { useProjectPanels } from "../hooks/useProjectPanels";
import { useBrowserSessionLinkNav } from "../hooks/useBrowserSessionDock";
import { useWorkspaceBudget } from "../hooks/useWorkspaceBudget";
import { useGlobalShortcuts } from "../hooks/use-global-shortcuts";
import type { ShortcutBinding } from "../lib/keyboard-bindings";
import { selectWorkspacePrefs, useWorkspaceStore } from "../stores/workspace-store";
import { CONTEXT_TABS, type WorkspacePrefs } from "./project/workspace-prefs";
import {
  KEEP_ALIVE_PANE_CLOSED,
  nextKeepAlivePaneState,
  type KeepAlivePaneState,
} from "../lib/keep-alive-pane";
import { useProjectMcpStatus } from "../hooks/use-mcp-status";
import { ProjectMainArea, ProjectWorkspaceLayout } from "./project/ProjectWorkspaceLayout";
import { ProjectLazyPaneFallback } from "./project/ProjectLazyPaneFallback";
import { ProjectOverlays } from "./project/ProjectOverlays";
import { ProjectWorkbenchContent } from "./project/ProjectWorkbenchContent";

const FileExplorer = lazy(() =>
  import("./FileExplorer").then((module) => ({ default: module.FileExplorer })),
);
const GitChanges = lazy(() =>
  import("./GitChanges").then((module) => ({ default: module.GitChanges })),
);
const GitHistory = lazy(() =>
  import("./GitHistory").then((module) => ({ default: module.GitHistory })),
);
const ShellTerminalPanel = lazy(() =>
  import("./ShellTerminalPanel").then((module) => ({ default: module.ShellTerminalPanel })),
);

export function ProjectPage({
  project,
  visible = true,
  allProjects = [],
  openProjects,
  onNavigateHome,
  onSwitchProject,
  onCloseProject,
  onOpen,
}: {
  project: Project;
  visible?: boolean;
  allProjects?: Project[];
  /** 当前已打开（挂载）的项目窗口，展示在左侧项目栏。必传：项目栏语义
   * 是「仅展示已打开的窗口」，不在组件内回退 allProjects，避免两套语义。 */
  openProjects: Project[];
  /** 全局 rail 入口：定向返回欢迎页的聊天/项目/架构空间。 */
  onNavigateHome?: (space: "chat" | "projects" | "architecture") => void;
  onSwitchProject: (project: Project) => void;
  onCloseProject?: (project: Project) => void;
  onOpen: () => void;
}) {
  const panels = useProjectPanels(project.id);
  const {
    openFiles,
    terminalHeight,
    handleFileSelect,
    handleFileTreeRename,
    handleFileTreeDelete,
    handleDiffFileSelect,
    handleCommitSelect,
    handleCommitFileClick,
    commitTerminalHeight,
  } = panels;

  // 终端 dock 两态机：mounted 后保持挂载（xterm/PTY 保活），
  // visible 只控制显示；仅「结束会话」卸载组件并 kill shell。
  const [terminalDock, setTerminalDock] = useState<KeepAlivePaneState>(KEEP_ALIVE_PANE_CLOSED);
  const [showMcpStatus, setShowMcpStatus] = useState(false);
  const {
    status: mcpStatus,
    checking: mcpChecking,
    updatingServer: mcpUpdatingServer,
    refresh: refreshMcpStatus,
    setServerEnabled: toggleMcpServerEnabled,
  } = useProjectMcpStatus(project.path, visible);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessionWorkbenchVisible, setSessionWorkbenchVisible] = useState(true);
  // 布局偏好按工作区持久化；setter 经 store 校验后落盘。
  const workspacePrefs = useWorkspaceStore(selectWorkspacePrefs(project.id));
  const sessionSidebarCollapsed = workspacePrefs.sessionSidebarCollapsed;
  const editorPaneRatio = workspacePrefs.editorPaneRatio;
  const contextTab = workspacePrefs.contextTab;
  const contextNavWidth = workspacePrefs.contextNavWidth;
  const setWorkspacePref = useCallback(
    (patch: Partial<WorkspacePrefs>) => useWorkspaceStore.getState().setPrefs(project.id, patch),
    [project.id],
  );
  const setSessionSidebarCollapsed = useCallback(
    (value: boolean) => setWorkspacePref({ sessionSidebarCollapsed: value }),
    [setWorkspacePref],
  );
  const setEditorPaneRatio = useCallback(
    (value: number) => setWorkspacePref({ editorPaneRatio: value }),
    [setWorkspacePref],
  );
  const setContextTab = useCallback(
    (value: ContextNavTab) => setWorkspacePref({ contextTab: value }),
    [setWorkspacePref],
  );
  const setContextNavWidth = useCallback(
    (value: number) => setWorkspacePref({ contextNavWidth: value }),
    [setWorkspacePref],
  );

  // 项目工作区全局键位：Mod+1..4 切上下文导航页签（会话/文件/
  // 变更/历史，顺序与 CONTEXT_TABS 单一出处）、Mod+J 切终端 dock 显隐
  // （与 StatusDockBar 同一状态机路径，隐藏≠结束，PTY 保活语义不变）。
  // 仅可见工作区注册——多项目保活下隐藏实例不响应。
  const workspaceShortcuts = useMemo<ShortcutBinding[]>(
    () => [
      ...CONTEXT_TABS.map((tab, index): ShortcutBinding => ({
        key: String(index + 1),
        mod: true,
        handler: () => setWorkspacePref({ contextTab: tab }),
      })),
      {
        key: "j",
        mod: true,
        handler: () => setTerminalDock((state) => nextKeepAlivePaneState(state, "toggle")),
      },
    ],
    [setWorkspacePref],
  );
  useGlobalShortcuts(workspaceShortcuts, { enabled: visible });

  // 空间预算：偏好为冻结输入，窄窗临时适配只体现在 budget 输出。
  // 编辑区内容判定收敛到 panels 单一派生值。
  const hasEditorContent = panels.hasEditorContent;
  const budget = useWorkspaceBudget({
    navOpen: !sessionSidebarCollapsed,
    navWidthPref: contextNavWidth,
    terminalOpen: terminalDock.visible,
    terminalHeightPref: terminalHeight,
    dualPaneRequested: sessionWorkbenchVisible && hasEditorContent,
    editorRatioPref: editorPaneRatio,
  });

  const handleSelectSession = useCallback((sessionId: string | null) => {
    if (sessionId) setSessionWorkbenchVisible(true);
    setActiveSessionId(sessionId);
  }, []);

  // 扩大/还原主区：收起/恢复会话 pane（浏览器标签等共用，切换不触发重跑）。
  const handleExpandMainArea = useCallback(() => {
    setSessionWorkbenchVisible((visible) => !visible);
  }, []);

  // Files 面板是 lazy 块（含 seti 图标 eager 资源），首次打开才求值会卡顿；
  // 挂载后的空闲窗口预取，让首次点击命中缓存。
  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => {
      void import("./FileExplorer");
    }, 600);
    return () => window.clearTimeout(timer);
  }, [visible]);

  // 浏览器 = 主区标签：开/关标签只影响视图；进程生命周期由
  // 面板头部「关闭浏览器」承担（隐藏 ≠ 结束）。无头化后 Agent 执行不再
  // 自动弹出浏览器标签，仅用户点击链接时主动打开。
  const { activeEditorTab, handleOpenBrowserTab } = panels;
  // 导航列表 ↔ 主区 diff 对应：变更页按 (path, staged)、历史页按 hash 高亮。
  const activeDiffTab = activeEditorTab?.kind === "diff" ? activeEditorTab.diff : null;
  const activeFileDiff =
    activeDiffTab?.kind === "file"
      ? { path: activeDiffTab.filePath, staged: activeDiffTab.staged }
      : null;
  const activeCommitHash =
    activeDiffTab?.kind === "commit" || activeDiffTab?.kind === "commit-file"
      ? activeDiffTab.hash
      : null;
  const openBrowserPanel = useCallback(() => {
    handleOpenBrowserTab();
    if (!budget.dualPane) setSessionWorkbenchVisible(false);
  }, [handleOpenBrowserTab, budget.dualPane]);
  const { navigateToUrl: handleOpenMarkdownLink } = useBrowserSessionLinkNav({
    activeSessionId,
    projectPath: project.path,
    onOpen: openBrowserPanel,
  });

  const railNode = <AppRail space="project" onNavigateHome={onNavigateHome} />;

  const [navOverlayOpen, setNavOverlayOpen] = useState(
    () => budget.navWidth === 0 && !activeSessionId,
  );

  useEffect(() => {
    if (budget.navWidth > 0) setNavOverlayOpen(false);
  }, [budget.navWidth]);

  useEffect(() => {
    if (!navOverlayOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !document.querySelector('[role="dialog"], [role="alertdialog"]')
      ) {
        setNavOverlayOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [navOverlayOpen]);

  const handleOverlaySelectSession = useCallback(
    (id: string | null) => {
      handleSelectSession(id);
      setNavOverlayOpen(false);
    },
    [handleSelectSession],
  );

  const renderContextNav = (overlay: boolean) => (
    <ContextNav
      project={project}
      openProjects={openProjects}
      allProjects={allProjects}
      activeTab={contextTab}
      onTabChange={setContextTab}
      width={contextNavWidth}
      onWidthCommit={setContextNavWidth}
      onSwitchProject={onSwitchProject}
      onCloseProject={(target) => onCloseProject?.(target)}
      onOpenProject={onOpen}
      onCollapse={() => (overlay ? setNavOverlayOpen(false) : setSessionSidebarCollapsed(true))}
      sessionContent={
        <SessionPanel
          project={project}
          activeSessionId={activeSessionId}
          onSelectSession={overlay ? handleOverlaySelectSession : handleSelectSession}
        />
      }
      filesContent={
        <ErrorBoundary label="文件浏览器">
          <Suspense fallback={<ProjectLazyPaneFallback label="文件列表加载中..." />}>
            <FileExplorer
              projectPath={project.path}
              onFileSelect={(...args: Parameters<typeof handleFileSelect>) => {
                handleFileSelect(...args);
                if (!budget.dualPane) setSessionWorkbenchVisible(false);
                if (overlay) setNavOverlayOpen(false);
              }}
              onFileRename={handleFileTreeRename}
              onFileDelete={handleFileTreeDelete}
              openFilePaths={openFiles.map((tab) => tab.path)}
              active={visible}
            />
          </Suspense>
        </ErrorBoundary>
      }
      changesContent={
        <ErrorBoundary label="Git 变更">
          <Suspense fallback={<ProjectLazyPaneFallback label="Git 变更加载中..." />}>
            <GitChanges
              projectPath={project.path}
              onFileSelect={(...args: Parameters<typeof handleDiffFileSelect>) => {
                handleDiffFileSelect(...args);
                if (!budget.dualPane) setSessionWorkbenchVisible(false);
                if (overlay) setNavOverlayOpen(false);
              }}
              activeFileDiff={activeFileDiff}
            />
          </Suspense>
        </ErrorBoundary>
      }
      historyContent={
        <ErrorBoundary label="Git 历史">
          <Suspense fallback={<ProjectLazyPaneFallback label="Git 历史加载中..." />}>
            <GitHistory
              projectPath={project.path}
              onCommitSelect={(...args: Parameters<typeof handleCommitSelect>) => {
                handleCommitSelect(...args);
                if (!budget.dualPane) setSessionWorkbenchVisible(false);
                if (overlay) setNavOverlayOpen(false);
              }}
              onFileClick={handleCommitFileClick}
              activeCommitHash={activeCommitHash}
            />
          </Suspense>
        </ErrorBoundary>
      }
    />
  );

  const sessionPanelNode =
    !sessionSidebarCollapsed && budget.navWidth > 0 ? (
      renderContextNav(false)
    ) : navOverlayOpen && budget.navWidth === 0 ? (
      <>
        <div
          aria-hidden="true"
          onClick={() => setNavOverlayOpen(false)}
          className="absolute inset-y-0 left-rail right-0 z-sheet bg-overlay"
        />
        <div className="absolute inset-y-0 left-rail z-sheet-content w-drawer bg-sidebar shadow-lg [&>aside]:!w-full">
          {renderContextNav(true)}
        </div>
      </>
    ) : (
      <div className="flex w-nav-collapsed shrink-0 flex-col items-center border-r border-border-subtle bg-sidebar py-2">
        <button
          type="button"
          className="flex size-control-sm pointer-coarse:size-control-touch items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          aria-label="展开导航"
          title="展开导航"
          onClick={() => {
            if (budget.navWidth > 0) setSessionSidebarCollapsed(false);
            else setNavOverlayOpen(true);
          }}
        >
          <PanelLeftOpen className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    );

  const workbenchNode = (
    <ProjectWorkbenchContent
      project={project}
      activeSessionId={activeSessionId}
      mcpStatus={mcpStatus}
      mcpChecking={mcpChecking}
      panels={panels}
      sessionWorkbenchVisible={sessionWorkbenchVisible}
      onSessionWorkbenchVisibleChange={setSessionWorkbenchVisible}
      onSelectSession={handleSelectSession}
      onOpenMarkdownLink={handleOpenMarkdownLink}
      onOpenMcpStatus={() => setShowMcpStatus(true)}
      workspaceVisible={visible}
      budget={budget}
      editorPaneRatio={editorPaneRatio}
      onEditorPaneRatioChange={setEditorPaneRatio}
      onExpandMainArea={handleExpandMainArea}
    />
  );

  // 隐藏 ≠ 结束：mount 后隐藏走 CSS，PTY/xterm 保活；仅 terminate 卸载。
  const shellTerminalNode = terminalDock.mounted ? (
    <Suspense fallback={null}>
      <ShellTerminalPanel
        projectPath={project.path}
        projectId={project.id}
        isActive={visible}
        visible={terminalDock.visible}
        onHide={() => setTerminalDock((state) => nextKeepAlivePaneState(state, "hide"))}
        onTerminate={() => setTerminalDock((state) => nextKeepAlivePaneState(state, "terminate"))}
        height={budget.terminalHeight}
        onResizeCommit={commitTerminalHeight}
      />
    </Suspense>
  ) : undefined;

  const statusDockNode = (
    <StatusDockBar
      terminalActive={terminalDock.visible}
      onToggleTerminal={() => setTerminalDock((state) => nextKeepAlivePaneState(state, "toggle"))}
      browserActive={panels.activeEditorTab?.kind === "browser"}
      onToggleBrowser={() => {
        if (panels.activeEditorTab?.kind === "browser") panels.handleCloseBrowserTab();
        else {
          panels.handleOpenBrowserTab();
          if (!budget.dualPane) setSessionWorkbenchVisible(false);
        }
      }}
      statusText={project.name}
    />
  );

  const mainNode = (
    <ProjectMainArea
      workbench={workbenchNode}
      shellTerminal={shellTerminalNode}
      statusDock={statusDockNode}
    />
  );

  const overlayNode = (
    <ProjectOverlays
      showMcpStatus={showMcpStatus}
      mcpStatus={mcpStatus}
      mcpChecking={mcpChecking}
      mcpUpdatingServer={mcpUpdatingServer}
      onCloseMcpStatus={() => setShowMcpStatus(false)}
      onRefreshMcpStatus={() => {
        refreshMcpStatus().catch(console.error);
      }}
      onToggleMcpServer={(serverName, enabled) => {
        toggleMcpServerEnabled(serverName, enabled).catch(console.error);
      }}
    />
  );

  return (
    <ProjectWorkspaceLayout
      visible={visible}
      rail={railNode}
      sessionPanel={sessionPanelNode}
      main={mainNode}
      overlays={overlayNode}
    />
  );
}
