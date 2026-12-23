import * as React from "react";
import {
  AlertTriangle,
  Folder,
  FolderClock,
  FolderOpen,
  Loader2,
  PanelLeftOpen,
  RefreshCw,
  X,
} from "lucide-react";
import { useChatCategoriesQuery, useChatSessionsQuery } from "../../hooks/use-chat-queries";
import { useChatWorkspaceOverviewQuery } from "../../hooks/use-chat-workspace-overview";
import { isMacPlatform } from "../../lib/keyboard-bindings";
import { useChatFilesStore } from "../../stores/chat-files-store";
import { useUIStore } from "../../stores/ui-store";
import { cn } from "../../lib/cn";
import { AppLayout, type AppLayoutProps } from "../layout/app-layout";
import { Button } from "../ui/button";
import { FileExplorer } from "../FileExplorer";
import { FileViewer } from "../FileViewer";
import {
  closeAllTabs,
  closeOtherTabs,
  closeTab,
  closeTabsToRight,
  deleteFileTab,
  EMPTY_EDITOR_TABS,
  fileTabs,
  openFileTab,
  renameFileTab,
  selectTab,
  type EditorTabsState,
} from "../project/main-tabs";
import { ChatFilesDirectoryNav } from "./ChatFilesDirectoryNav";
import {
  buildChatFileRoots,
  inferHomeDir,
  pathBaseName,
  pickDefaultSessionId,
  pickInitialRoot,
  splitPathDisplay,
} from "./chat-files-model";

export interface ChatCategoryFilesOpenLayoutProps extends AppLayoutProps {
  categoryId: string;
  sessionId: string;
}

function FilesPlaceholder({
  icon,
  text,
  action,
}: {
  icon: React.ReactNode;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-8 text-center text-xs leading-5 text-muted-foreground">
      <div className="text-muted-foreground">{icon}</div>
      <p className="max-w-52 text-pretty">{text}</p>
      {action}
    </div>
  );
}

const MOD_KEY = isMacPlatform() ? "⌘" : "Ctrl+";

export function ChatCategoryFilesOpenLayout({
  categoryId,
  sessionId,
  ...layoutProps
}: ChatCategoryFilesOpenLayoutProps) {
  const closeChatFiles = useChatFilesStore((state) => state.close);
  const sidebarCollapsed = useUIStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useUIStore((state) => state.toggleSidebar);
  const categoriesQuery = useChatCategoriesQuery();
  const category = categoriesQuery.data?.find((item) => item.id === categoryId) ?? null;
  const sessionsQuery = useChatSessionsQuery(categoryId, true);
  const sessions = React.useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data]);

  const [selectedSessionId, setSelectedSessionId] = React.useState<string | null>(sessionId);
  React.useEffect(() => {
    if (!sessionsQuery.data) return;
    if (selectedSessionId && sessions.some((session) => session.id === selectedSessionId)) return;
    setSelectedSessionId(pickDefaultSessionId(sessionId, sessions));
  }, [selectedSessionId, sessionId, sessions, sessionsQuery.data]);

  const overviewQuery = useChatWorkspaceOverviewQuery(categoryId, selectedSessionId);
  const roots = React.useMemo(() => buildChatFileRoots(overviewQuery.data), [overviewQuery.data]);
  const [selectedRoot, setSelectedRoot] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (roots.length === 0) {
      if (selectedRoot !== null) setSelectedRoot(null);
      return;
    }
    if (selectedRoot && roots.some((root) => root.path === selectedRoot && !root.error)) return;
    setSelectedRoot(pickInitialRoot(roots));
  }, [roots, selectedRoot]);

  const [tabsState, setTabsState] = React.useState<EditorTabsState>(EMPTY_EDITOR_TABS);
  const [previewVisible, setPreviewVisible] = React.useState(false);
  const openFileTabFromTree = React.useCallback(
    (path: string, name: string) => {
      setTabsState((state) => openFileTab(state, path, name, selectedRoot ?? undefined));
      setPreviewVisible(true);
    },
    [selectedRoot],
  );

  const sessionRoot = roots.find((root) => root.kind === "session") ?? null;
  const selectedRootIsMissingSessionDir =
    sessionRoot !== null &&
    selectedRoot === sessionRoot.path &&
    !overviewQuery.data?.sessionDirExists;
  const tabs = React.useMemo(() => fileTabs(tabsState), [tabsState]);
  const openFilePaths = React.useMemo(() => tabs.map((tab) => tab.path), [tabs]);
  const showPreview = previewVisible && tabs.length > 0;
  const categoryName = category?.name ?? categoryId;

  const homeDir = React.useMemo(
    () => inferHomeDir([overviewQuery.data?.sessionDir, ...roots.map((root) => root.path)]),
    [overviewQuery.data?.sessionDir, roots],
  );
  const crumb = React.useMemo(
    () => (selectedRoot ? splitPathDisplay(selectedRoot, { homeDir, maxChars: 26 }) : null),
    [homeDir, selectedRoot],
  );

  const [treeReloadToken, setTreeReloadToken] = React.useState(0);
  const refetchOverview = overviewQuery.refetch;
  const refreshAll = React.useCallback(() => {
    setTreeReloadToken((token) => token + 1);
    void refetchOverview();
  }, [refetchOverview]);

  const showTree =
    !overviewQuery.isLoading &&
    !overviewQuery.isError &&
    selectedRoot !== null &&
    !selectedRootIsMissingSessionDir;

  const sidebar = sidebarCollapsed ? (
    <div className="flex h-full w-full flex-col items-center py-3">
      <Button
        variant="ghost"
        size="icon"
        aria-label="展开文件侧栏"
        title="展开文件侧栏"
        onClick={toggleSidebar}
      >
        <PanelLeftOpen className="size-4" aria-hidden="true" />
      </Button>
    </div>
  ) : (
    <div className="flex h-full w-full min-w-0 flex-col overflow-hidden bg-sidebar text-foreground-secondary">
      <header className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <FolderOpen className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="shrink-0 text-xs font-semibold text-foreground">文件</span>
          <span
            className="min-w-0 truncate rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
            title={`分类 · ${categoryName}`}
          >
            {categoryName}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="关闭文件侧栏"
          title="关闭文件侧栏"
          onClick={closeChatFiles}
        >
          <X aria-hidden="true" />
        </Button>
      </header>

      <ChatFilesDirectoryNav
        roots={roots}
        selectedRoot={selectedRoot}
        onSelectRoot={setSelectedRoot}
        sessions={sessions}
        selectedSessionId={selectedSessionId}
        onSelectSession={setSelectedSessionId}
        sessionDirExists={overviewQuery.data?.sessionDirExists ?? false}
        loading={overviewQuery.isLoading}
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          className="flex min-h-8 shrink-0 items-center gap-1.5 border-b border-border-subtle pl-2.5 pr-1"
          title={selectedRoot ?? undefined}
        >
          <Folder className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="flex min-w-0 flex-1 items-baseline font-mono text-[10px]">
            {crumb ? (
              <>
                {crumb.parent && (
                  <span className="min-w-0 shrink overflow-hidden truncate text-muted-foreground">
                    {crumb.parent}/
                  </span>
                )}
                <span className="max-w-[62%] shrink-0 overflow-hidden truncate font-medium text-foreground">
                  {crumb.name}
                </span>
              </>
            ) : (
              <span className="truncate text-muted-foreground">未选择位置</span>
            )}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-6"
            title="刷新目录与文件树"
            aria-label="刷新目录与文件树"
            onClick={refreshAll}
          >
            <RefreshCw
              className={cn("size-3", overviewQuery.isFetching && "animate-spin")}
              aria-hidden="true"
            />
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {overviewQuery.isLoading ? (
            <FilesPlaceholder
              icon={<Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" />}
              text="正在读取目录…"
            />
          ) : overviewQuery.isError ? (
            <FilesPlaceholder
              icon={<AlertTriangle className="size-4 text-destructive" aria-hidden="true" />}
              text={`目录读取失败：${String(overviewQuery.error)}`}
              action={
                <Button type="button" variant="outline" size="sm" onClick={refreshAll}>
                  重新读取
                </Button>
              }
            />
          ) : !selectedRoot ? (
            <FilesPlaceholder
              icon={<FolderOpen className="size-4" aria-hidden="true" />}
              text="暂无可用位置；绑定共享工程目录后即可浏览文件。"
            />
          ) : selectedRootIsMissingSessionDir ? (
            <FilesPlaceholder
              icon={<FolderClock className="size-4" aria-hidden="true" />}
              text="会话临时目录尚未创建；发送首条消息后会随运行自动生成。"
            />
          ) : (
            <FileExplorer
              key={selectedRoot}
              refreshSignal={treeReloadToken}
              projectPath={selectedRoot}
              showToolbar={false}
              onFileSelect={openFileTabFromTree}
              onFileRename={(currentPath, nextPath) =>
                setTabsState((state) =>
                  renameFileTab(state, currentPath, nextPath, pathBaseName(nextPath)),
                )
              }
              onFileDelete={(deletedPath) =>
                setTabsState((state) => deleteFileTab(state, deletedPath))
              }
              openFilePaths={openFilePaths}
            />
          )}
        </div>

        {showTree && (
          <div
            className="flex min-h-6 shrink-0 items-center justify-center gap-1.5 border-t border-border-subtle px-2 text-[10px] text-muted-foreground"
            title="选中文件后复制，可直接粘贴到访达或其它应用；粘贴会把剪贴板文件复制进选中目录"
          >
            <span>{MOD_KEY}C 复制</span>
            <span aria-hidden="true">·</span>
            <span>{MOD_KEY}V 粘贴</span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <AppLayout
      {...layoutProps}
      sidebar={sidebar}
      chatHeader={showPreview ? undefined : layoutProps.chatHeader}
      chatFooter={showPreview ? undefined : layoutProps.chatFooter}
    >
      {!showPreview && layoutProps.children}
      {tabs.length > 0 && (
        <section
          key="chat-file-viewer"
          className={cn(
            "min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden bg-background",
            showPreview ? "flex" : "hidden",
          )}
          aria-label="分类文件预览与编辑"
        >
          <FileViewer
            tabs={tabs}
            activeTabId={tabsState.activeTabId}
            projectPath={selectedRoot ?? ""}
            onSelectTab={(tabId) => setTabsState((state) => selectTab(state, tabId))}
            onCloseTab={(tabId) => setTabsState((state) => closeTab(state, tabId))}
            onCloseOtherTabs={(tabId) => setTabsState((state) => closeOtherTabs(state, tabId))}
            onCloseTabsToRight={(tabId) => setTabsState((state) => closeTabsToRight(state, tabId))}
            onCloseAllTabs={() => setTabsState(closeAllTabs())}
            onHide={() => setPreviewVisible(false)}
            hideLabel="关闭文件预览并返回会话"
          />
        </section>
      )}
    </AppLayout>
  );
}
