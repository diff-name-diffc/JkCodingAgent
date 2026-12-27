import { lazy, Suspense } from "react";
import type { Project } from "../../types";
import type { useEditorTabs } from "../../hooks/use-editor-tabs";
import type { SessionController } from "../../hooks/use-session-queries";
import { useSplitter } from "../../hooks/use-splitter";
import { cn } from "../../lib/cn";
import { Conversation, type McpControl } from "../chat/Conversation";
import { ErrorBoundary } from "../ErrorBoundary";
import { MarkdownLinkProvider } from "../markdown/MarkdownLinkContext";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/empty-state";
import { ProjectLazyPaneFallback } from "./ProjectLazyPaneFallback";
import { splitDualPaneWidths, type WorkspaceBudget } from "./workspace-budget";

const FileViewer = lazy(() => import("../FileViewer").then((m) => ({ default: m.FileViewer })));
const GitDiffViewer = lazy(() =>
  import("../git/GitDiffViewer").then((m) => ({ default: m.GitDiffViewer })),
);
const BrowserPanel = lazy(() =>
  import("../browser/BrowserPanel").then((m) => ({ default: m.BrowserPanel })),
);

interface Props {
  project: Project;
  sessions: SessionController;
  panels: ReturnType<typeof useEditorTabs>;
  visible: boolean;
  showChat: boolean;
  showEditor: boolean;
  onShowChat: () => void;
  onToggleChat: () => void;
  onDirtyChange: (dirty: boolean) => void;
  mcp: McpControl;
  onOpenLink: (url: string) => Promise<void>;
  budget: WorkspaceBudget;
  onResize: (ratio: number) => void;
}

export function ProjectWorkbench({
  project,
  sessions,
  panels,
  visible,
  showChat,
  showEditor,
  onShowChat,
  onToggleChat,
  onDirtyChange,
  mcp,
  onOpenLink,
  budget,
  onResize,
}: Props) {
  const { active, creating, loading, createError, error } = sessions;
  const { activeEditorTab: tab, fileViewer } = panels;
  const diff = tab?.kind === "diff" ? tab.diff : null;
  const dual = showChat && showEditor;
  const inner = budget.editorWidth + budget.chatWidth;
  const split = useSplitter({
    orientation: "vertical",
    mode: "ratio",
    invert: true,
    ariaLabel: "调整会话和编辑器宽度",
    getValue: () => (dual ? budget.editorWidth / inner : 0.5),
    getBounds: () => ({ min: 0, max: 1 }),
    getDefaultValue: () => 0.5,
    onCommit: onResize,
  });
  const widths = splitDualPaneWidths(budget.chatWidth, budget.editorWidth, split.value);
  const columns = dual
    ? `${widths.chatWidth}px ${budget.splitterWidth}px ${widths.editorWidth}px`
    : undefined;

  return (
    <div
      className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden"
      style={{ gridTemplateColumns: columns }}
    >
      <div className={cn("min-h-0 min-w-0", !showChat && "hidden")}>
        <ErrorBoundary label="会话">
          {active ? (
            <MarkdownLinkProvider onOpenUrl={onOpenLink}>
              <Conversation
                key={active.id}
                session={active}
                project={project}
                mcp={mcp}
                onClose={panels.hasEditorContent ? onToggleChat : undefined}
              />
            </MarkdownLinkProvider>
          ) : loading || creating ? (
            <ProjectLazyPaneFallback label={creating ? "正在创建会话…" : "正在读取会话…"} />
          ) : (
            <EmptyState
              className="h-full"
              title={error ? "无法读取会话" : createError ? "创建失败" : "暂无项目会话"}
              description={error || createError ? String(error ?? createError) : undefined}
              action={
                <Button onClick={() => (error ? void sessions.retry() : sessions.start())}>
                  {error ? "重试" : "新建会话"}
                </Button>
              }
            />
          )}
        </ErrorBoundary>
      </div>
      {dual && (
        <div
          {...split.separator}
          className="flex cursor-col-resize touch-none select-none justify-center hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring active:bg-primary/20"
        >
          <span className="h-full w-px bg-border-subtle" />
        </div>
      )}
      {tab && (
        <div className={cn("min-h-0 min-w-0 overflow-hidden", !showEditor && "hidden")}>
          <ErrorBoundary label="编辑区" onClose={onShowChat} closeLabel="返回会话">
            <Suspense fallback={<ProjectLazyPaneFallback label="编辑器加载中…" />}>
              <FileViewer
                {...fileViewer}
                active={visible && showEditor}
                projectPath={project.path}
                onHide={onShowChat}
                onDirtyChange={onDirtyChange}
              >
                {tab.kind === "browser" ? (
                  <BrowserPanel
                    key={active?.id}
                    sessionId={active?.id ?? null}
                    active={visible && showEditor}
                    expanded={!showChat}
                    onToggleExpanded={budget.dualPane ? onToggleChat : undefined}
                  />
                ) : (
                  diff && <GitDiffViewer key={tab.id} projectPath={project.path} target={diff} />
                )}
              </FileViewer>
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
    </div>
  );
}
