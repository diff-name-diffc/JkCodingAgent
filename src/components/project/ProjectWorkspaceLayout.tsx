import type React from "react";
import type { ReactNode, RefObject } from "react";
import { cn } from "../../lib/cn";

interface ProjectWorkspaceLayoutProps {
  visible: boolean;
  rail: ReactNode;
  sessionPanel?: ReactNode;
  main: ReactNode;
  overlays?: ReactNode;
}

export function ProjectWorkspaceLayout({
  visible,
  rail,
  sessionPanel,
  main,
  overlays,
}: ProjectWorkspaceLayoutProps) {
  return (
    <div
      className={cn(
        "absolute inset-0 flex min-h-0 min-w-0 overflow-hidden bg-background text-foreground",
        visible ? "visible z-10" : "invisible z-0 pointer-events-none",
      )}
    >
      {rail}
      {sessionPanel}
      {main}
      {overlays}
    </div>
  );
}

interface ProjectMainAreaProps {
  workbench: ReactNode;
  shellTerminal?: ReactNode;
  statusDock?: ReactNode;
}

export function ProjectMainArea({ workbench, shellTerminal, statusDock }: ProjectMainAreaProps) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {workbench}
      </div>
      {shellTerminal}
      {statusDock}
    </div>
  );
}

interface ProjectWorkbenchProps {
  workspaceSplitRef: RefObject<HTMLDivElement | null>;
  columnCount: number;
  gridTemplateColumns: string;
  showSessionPane: boolean;
  sessionPane?: ReactNode;
  showEditorPane: boolean;
  editorPane?: ReactNode;
  emptyPane?: ReactNode;
  onEditorPaneResizeStart: (event: React.MouseEvent<HTMLDivElement>) => void;
  onEditorPaneResizeKey?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  onEditorPaneResizeDoubleClick?: () => void;
  editorPaneRatio?: number;
}

export function ProjectWorkbench({
  workspaceSplitRef,
  columnCount,
  gridTemplateColumns,
  showSessionPane,
  sessionPane,
  showEditorPane,
  editorPane,
  emptyPane,
  onEditorPaneResizeStart,
  onEditorPaneResizeKey,
  onEditorPaneResizeDoubleClick,
  editorPaneRatio,
}: ProjectWorkbenchProps) {
  return (
    <div
      ref={workspaceSplitRef}
      className="grid min-h-0 min-w-0 flex-1 overflow-hidden bg-background"
      style={{ gridTemplateColumns }}
    >
      {showSessionPane && (
        <div className="flex min-h-0 min-w-0 overflow-hidden [&>*]:h-full [&>*]:min-w-0">
          {sessionPane}
        </div>
      )}

      {columnCount === 2 && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽或方向键调整会话与编辑区宽度，双击恢复默认"
          tabIndex={0}
          aria-valuenow={
            editorPaneRatio !== undefined
              ? Math.round(Math.max(0, Math.min(1, editorPaneRatio)) * 100)
              : undefined
          }
          aria-valuemin={0}
          aria-valuemax={100}
          onMouseDown={onEditorPaneResizeStart}
          onKeyDown={onEditorPaneResizeKey}
          onDoubleClick={onEditorPaneResizeDoubleClick}
          className="group relative h-full cursor-col-resize select-none bg-background focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring"
        >
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border-subtle transition-colors group-hover:bg-primary group-focus-visible:bg-primary"
          />
        </div>
      )}

      {showEditorPane && (
        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-border-subtle bg-background [&>*]:min-h-0 [&>*]:w-full [&>*]:flex-1">
          {editorPane}
        </div>
      )}

      {columnCount === 0 && emptyPane}
    </div>
  );
}
