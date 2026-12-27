import { useCallback, useId, useRef, useState } from "react";
import { Check, ChevronsDown, Folder, FolderPlus, PanelLeftClose, X } from "lucide-react";
import type { Project } from "../../types";
import { cn } from "../../lib/cn";
import { useSplitterKeyboard } from "../../hooks/use-splitter-keyboard";
import { isRovingKey, nextRovingIndex } from "../../lib/roving-index";
import { ProjectAvatar } from "../ProjectAvatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { Button } from "../ui/button";

export type ContextNavTab = "sessions" | "files" | "changes" | "history";

const NAV_MIN = 216;
const NAV_MAX = 320;
const NAV_DEFAULT = 248;

interface ContextNavProps {
  project: Project;
  openProjects: Project[];
  allProjects: Project[];
  activeTab: ContextNavTab;
  onTabChange: (tab: ContextNavTab) => void;
  width: number;
  onWidthCommit: (width: number) => void;
  onSwitchProject: (project: Project) => void;
  onCloseProject: (project: Project) => void;
  onOpenProject: () => void;
  onCollapse?: () => void;
  sessionContent: React.ReactNode;
  filesContent: React.ReactNode;
  changesContent: React.ReactNode;
  historyContent: React.ReactNode;
}

const TABS: { key: ContextNavTab; label: string }[] = [
  { key: "sessions", label: "会话" },
  { key: "files", label: "文件" },
  { key: "changes", label: "变更" },
  { key: "history", label: "历史" },
];

export function ContextNav({
  project,
  openProjects,
  allProjects,
  activeTab,
  onTabChange,
  width,
  onWidthCommit,
  onSwitchProject,
  onCloseProject,
  onOpenProject,
  onCollapse,
  sessionContent,
  filesContent,
  changesContent,
  historyContent,
}: ContextNavProps) {
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const latest = useRef(width);
  const idPrefix = useId();
  const panelId = `${idPrefix}-panel`;

  const startResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = dragWidth ?? width;
      latest.current = startWidth;
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      const handleMove = (e: PointerEvent) => {
        const next = Math.min(NAV_MAX, Math.max(NAV_MIN, startWidth + e.clientX - startX));
        latest.current = next;
        setDragWidth(next);
      };
      const handleUp = () => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        onWidthCommit(latest.current);
        setDragWidth(null);
      };
      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
    },
    [dragWidth, width, onWidthCommit],
  );

  const renderedWidth = dragWidth ?? width;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeTabIndex = Math.max(
    0,
    TABS.findIndex((tab) => tab.key === activeTab),
  );
  const handleTabListKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (!isRovingKey(event.key, "horizontal")) return;
      event.preventDefault();
      const next = nextRovingIndex({
        count: TABS.length,
        current: activeTabIndex,
        key: event.key,
        wrap: true,
        orientation: "horizontal",
      });
      if (next === activeTabIndex) return;
      onTabChange(TABS[next].key);
      tabRefs.current[next]?.focus();
    },
    [activeTabIndex, onTabChange],
  );
  const splitterKeyboard = useSplitterKeyboard({
    orientation: "vertical",
    mode: "px",
    ariaLabel: "方向键调整导航宽度，双击恢复默认",
    getValue: () => renderedWidth,
    getBounds: () => ({ min: NAV_MIN, max: NAV_MAX }),
    getDefaultValue: () => NAV_DEFAULT,
    onCommit: onWidthCommit,
  });
  const closedProjects = allProjects.filter((p) => !openProjects.some((o) => o.id === p.id));

  return (
    <aside
      className="relative flex h-full min-h-0 shrink-0 flex-col border-r border-border-subtle bg-sidebar"
      style={{ width: renderedWidth }}
      aria-label="项目上下文导航"
    >
      <div className="flex items-center gap-1 px-2.5 pb-2 pt-2.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="group flex h-control-lg pointer-coarse:min-h-control-touch min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-[state=open]:bg-muted"
              title={`当前项目：${project.name}（点击切换）`}
            >
              <ProjectAvatar name={project.name} size="sm" />
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
                {project.name}
              </span>
              <ChevronsDown
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-60">
            {openProjects.length > 0 && (
              <>
                <DropdownMenuLabel>已打开的工作区</DropdownMenuLabel>
                {openProjects.map((p) => (
                  <div key={p.id} role="presentation" className="flex items-center gap-1">
                    <DropdownMenuItem
                      className="min-w-0 flex-1"
                      onSelect={() => onSwitchProject(p)}
                    >
                      <ProjectAvatar name={p.name} size="xs" />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      {p.id === project.id && (
                        <Check className="size-3.5 text-primary" aria-hidden="true" />
                      )}
                    </DropdownMenuItem>
                    {p.id !== project.id && (
                      <DropdownMenuItem
                        className="w-8 shrink-0 justify-center px-0 text-muted-foreground focus:text-destructive"
                        aria-label={`关闭工作区 ${p.name}`}
                        onSelect={(event) => {
                          event.preventDefault();
                          onCloseProject(p);
                        }}
                      >
                        <X aria-hidden="true" />
                      </DropdownMenuItem>
                    )}
                  </div>
                ))}
              </>
            )}
            {closedProjects.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>最近项目</DropdownMenuLabel>
                {closedProjects.map((p) => (
                  <DropdownMenuItem key={p.id} onSelect={() => onSwitchProject(p)}>
                    <Folder className="text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  </DropdownMenuItem>
                ))}
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onOpenProject}>
              <FolderPlus aria-hidden="true" />
              打开新项目…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {onCollapse && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0"
                aria-label="收起导航"
                onClick={onCollapse}
              >
                <PanelLeftClose aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">收起导航</TooltipContent>
          </Tooltip>
        )}
      </div>

      <div
        className="mx-2.5 mb-2 grid shrink-0 grid-cols-4 gap-0.5 rounded-lg bg-muted p-1"
        role="tablist"
        aria-label="项目导航内容"
        onKeyDown={handleTabListKeyDown}
      >
        {TABS.map(({ key, label }, index) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`${idPrefix}-${key}`}
              aria-controls={panelId}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              className={cn(
                "h-control-sm pointer-coarse:min-h-control-touch rounded-md text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring",
                active
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => onTabChange(key)}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        role="tabpanel"
        id={panelId}
        aria-labelledby={`${idPrefix}-${activeTab}`}
      >
        {activeTab === "sessions" && sessionContent}
        {activeTab === "files" && filesContent}
        {activeTab === "changes" && changesContent}
        {activeTab === "history" && historyContent}
      </div>

      <div
        {...splitterKeyboard}
        data-dragging={dragWidth != null}
        onPointerDown={startResize}
        className="group absolute inset-y-0 right-0 z-30 w-2 cursor-col-resize touch-none focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring"
      >
        <span
          aria-hidden="true"
          className="mx-auto block h-full w-px bg-transparent transition-colors group-hover:bg-primary/50 group-data-[dragging=true]:bg-primary"
        />
      </div>
    </aside>
  );
}
