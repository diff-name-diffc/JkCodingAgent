import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { PanelLeftOpen } from "lucide-react";
import type { Project } from "../types";
import { useEditorTabs } from "../hooks/use-editor-tabs";
import { useOpenBrowserLink } from "../hooks/use-open-browser-link";
import { useWorkspaceBudget } from "../hooks/useWorkspaceBudget";
import { useGlobalShortcuts } from "../hooks/use-global-shortcuts";
import { useSessions } from "../hooks/use-session-queries";
import { useProjectMcpStatus } from "../hooks/use-mcp-status";
import { selectWorkspacePrefs, useWorkspaceStore } from "../stores/workspace-store";
import {
  KEEP_ALIVE_PANE_CLOSED,
  nextKeepAlivePaneState,
  type KeepAlivePaneState,
} from "../lib/keep-alive-pane";
import { ChatCommands } from "./chat/command-palette";
import { NavigationSheet } from "./layout/NavigationSheet";
import { CONTEXT_TABS, type ContextTab, type WorkspacePrefs } from "./project/workspace-prefs";
import { ProjectLazyPaneFallback } from "./project/ProjectLazyPaneFallback";
import { ProjectWorkbench } from "./project/ProjectWorkbench";
import { ContextNav } from "./shell/ContextNav";
import { StatusDockBar } from "./shell/StatusDockBar";
import { SessionPanel } from "./SessionPanel";
import { ErrorBoundary } from "./ErrorBoundary";
import { Button } from "./ui/button";

const McpStatusDialog = lazy(() =>
  import("./McpStatusDialog").then((m) => ({ default: m.McpStatusDialog })),
);
const FileExplorer = lazy(() =>
  import("./FileExplorer").then((m) => ({ default: m.FileExplorer })),
);
const GitChanges = lazy(() => import("./git/GitChanges").then((m) => ({ default: m.GitChanges })));
const GitHistory = lazy(() => import("./git/GitHistory").then((m) => ({ default: m.GitHistory })));
const ShellTerminalPanel = lazy(() =>
  import("./ShellTerminalPanel").then((m) => ({ default: m.ShellTerminalPanel })),
);

interface Props {
  project: Project;
  visible: boolean;
  openProjects: Project[];
  onSwitchProject: (project: Project) => void;
  onCloseProject: (project: Project) => void;
  onOpen: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

export function ProjectPage({
  project,
  visible,
  openProjects,
  onSwitchProject,
  onCloseProject,
  onOpen,
  onDirtyChange,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [terminal, setTerminal] = useState<KeepAlivePaneState>(KEEP_ALIVE_PANE_CLOSED);
  const [showMcp, setShowMcp] = useState(false);
  const [commitMessage, setCommitMessage] = useState("");
  const [drawer, setDrawer] = useState(false);
  const [view, setView] = useState<"chat" | "split" | "editor">("split");
  const prefs = useWorkspaceStore(selectWorkspacePrefs(project.id));
  const { contextNavWidth, contextTab, sessionSidebarCollapsed, terminalHeight, editorPaneRatio } =
    prefs;
  const save = (patch: Partial<WorkspacePrefs>) =>
    useWorkspaceStore.getState().setPrefs(project.id, patch);
  const mcp = useProjectMcpStatus(project.path, visible);
  const budget = useWorkspaceBudget({
    navOpen: !sessionSidebarCollapsed,
    navWidthPref: contextNavWidth,
    terminalOpen: terminal.visible,
    terminalHeightPref: terminalHeight,
    dualPaneRequested: true,
    editorRatioPref: editorPaneRatio,
  });
  const { navFits, dualPane } = budget;
  const showConversation = useCallback(() => {
    setView((previous) => (dualPane && previous !== "chat" ? "split" : "chat"));
    setDrawer(false);
  }, [dualPane]);
  const revealEditor = useCallback(() => {
    setView((previous) => (dualPane && previous !== "editor" ? "split" : "editor"));
    setDrawer(false);
  }, [dualPane]);
  const panels = useEditorTabs(revealEditor);
  const sessions = useSessions(project, showConversation);
  const navigateToUrl = useOpenBrowserLink(
    sessions.active?.id ?? null,
    panels.handleOpenBrowserTab,
  );

  const editor = panels.hasEditorContent && view !== "chat";
  const chat = !editor || (view === "split" && dualPane);
  const tab = panels.activeEditorTab;
  const diff = tab?.kind === "diff" ? tab.diff : null;
  const browser = editor && tab?.kind === "browser";

  useEffect(() => {
    if (navFits || !visible) setDrawer(false);
  }, [navFits, visible]);
  useEffect(() => {
    if (!panels.hasEditorContent) {
      setView("split");
      onDirtyChange(false);
    }
  }, [panels.hasEditorContent, onDirtyChange]);

  function toggleNav() {
    if (navFits) save({ sessionSidebarCollapsed: !sessionSidebarCollapsed });
    else setDrawer((value) => !value);
  }
  function selectNav(contextTab: ContextTab) {
    save({ contextTab, ...(navFits && { sessionSidebarCollapsed: false }) });
    if (!navFits) setDrawer(true);
  }
  function toggleTerminal() {
    setTerminal((state) => nextKeepAlivePaneState(state, "toggle"));
  }
  useGlobalShortcuts(
    [
      ...CONTEXT_TABS.map((tab, index) => ({
        key: String(index + 1),
        mod: true,
        handler: () => selectNav(tab),
      })),
      { key: "j", mod: true, handler: toggleTerminal },
    ],
    { enabled: visible },
  );

  const nav = (
    <ContextNav
      project={project}
      openProjects={openProjects}
      overlay={!navFits}
      activeTab={contextTab}
      onTabChange={selectNav}
      width={contextNavWidth}
      onWidthCommit={(contextNavWidth) => save({ contextNavWidth })}
      onSwitchProject={(item) => {
        setDrawer(false);
        onSwitchProject(item);
      }}
      onCloseProject={onCloseProject}
      onOpenProject={onOpen}
      onCollapse={toggleNav}
    >
      <ErrorBoundary key={contextTab} label="项目导航">
        <Suspense fallback={<ProjectLazyPaneFallback label="正在加载…" />}>
          {contextTab === "sessions" && <SessionPanel controller={sessions} />}
          {contextTab === "files" && (
            <FileExplorer projectPath={project.path} {...panels.fileTree} active={visible} />
          )}
          {contextTab === "changes" && (
            <GitChanges
              message={commitMessage}
              setMessage={setCommitMessage}
              projectPath={project.path}
              onFileSelect={panels.handleDiffFileSelect}
              activeFileDiff={
                diff?.kind === "file" ? { path: diff.filePath, staged: diff.staged } : null
              }
            />
          )}
          {contextTab === "history" && (
            <GitHistory
              projectPath={project.path}
              onCommitSelect={panels.handleCommitSelect}
              onFileClick={panels.handleCommitFileClick}
              activeCommitHash={diff && diff.kind !== "file" ? diff.hash : null}
            />
          )}
        </Suspense>
      </ErrorBoundary>
    </ContextNav>
  );

  return (
    <>
      <ChatCommands
        controller={sessions}
        container={container}
        onShowConversation={showConversation}
        enabled={visible}
        onToggleSidebar={toggleNav}
      />
      {budget.navWidth ? (
        nav
      ) : (
        <div className="flex w-nav-collapsed shrink-0 flex-col items-center border-r border-border-subtle bg-sidebar backdrop-blur-glass py-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label="展开导航"
            title="展开导航"
            onClick={toggleNav}
          >
            <PanelLeftOpen />
          </Button>
        </div>
      )}
      {!navFits && visible && (
        <NavigationSheet title="工作区导航" open={drawer} onOpenChange={setDrawer}>
          {nav}
        </NavigationSheet>
      )}
      <div
        ref={container}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background/82"
      >
        <ProjectWorkbench
          project={project}
          panels={panels}
          sessions={sessions}
          visible={visible}
          showChat={chat}
          showEditor={editor}
          onShowChat={() => setView("chat")}
          onToggleChat={() => setView(chat ? "editor" : "split")}
          onDirtyChange={onDirtyChange}
          mcp={{ ...mcp, onOpen: () => setShowMcp(true) }}
          onOpenLink={navigateToUrl}
          budget={budget}
          onResize={(editorPaneRatio) => save({ editorPaneRatio })}
        />
        {terminal.mounted && (
          <Suspense fallback={null}>
            <ShellTerminalPanel
              projectId={project.id}
              isActive={visible}
              visible={terminal.visible}
              onHide={() => setTerminal((state) => nextKeepAlivePaneState(state, "hide"))}
              onTerminate={() => setTerminal((state) => nextKeepAlivePaneState(state, "terminate"))}
              height={budget.terminalHeight}
              onResizeCommit={(terminalHeight) => save({ terminalHeight })}
            />
          </Suspense>
        )}
        <StatusDockBar
          chat={chat}
          editor={editor}
          terminal={terminal.visible}
          browser={browser}
          hasEditor={panels.hasEditorContent}
          onChat={() => (chat && editor ? setView("editor") : showConversation())}
          onEditor={() => (chat && editor ? setView("chat") : revealEditor())}
          onTerminal={toggleTerminal}
          onBrowser={browser ? panels.handleCloseBrowserTab : panels.handleOpenBrowserTab}
        />
      </div>
      {visible && showMcp && (
        <Suspense fallback={null}>
          <McpStatusDialog connection={mcp} onClose={() => setShowMcp(false)} />
        </Suspense>
      )}
    </>
  );
}
