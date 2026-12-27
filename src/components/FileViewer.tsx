import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { FileDiff, Globe, MoreHorizontal, PanelRightClose, X } from "lucide-react";
import { FileGlyph, resolveFilePresentation } from "../file-icons";
import { FileTabPane } from "./file-viewer/FileTabPane";
import type { EditorTab } from "./project/main-tabs";
import { cn } from "../lib/cn";
import { isRovingKey, nextRovingIndex } from "../lib/roving-index";
import { ConfirmDialog } from "./settings/ConfirmDialog";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

function tabLabel(tab: EditorTab) {
  if (tab.kind === "file") return tab.name;
  if (tab.kind === "browser") return tab.title;
  return tab.diff.kind === "commit" ? tab.diff.message : tab.diff.label;
}

export function FileViewer({
  tabs,
  activeTabId,
  projectPath,
  onSelectTab,
  onCloseTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onCloseAllTabs,
  onHide,
  hideLabel = "隐藏文件编辑器",
  onDirtyChange,
  children,
  active = true,
}: {
  tabs: EditorTab[];
  activeTabId: string | null;
  projectPath: string;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onCloseOtherTabs: (tabId: string) => void;
  onCloseTabsToRight: (tabId: string) => void;
  onCloseAllTabs: () => void;
  onHide: () => void;
  hideLabel?: string;
  onDirtyChange?: (hasUnsaved: boolean) => void;
  children?: React.ReactNode;
  active?: boolean;
}) {
  const [dirtyTabIds, setDirtyTabIds] = useState<ReadonlySet<string>>(new Set());
  const [pendingClose, setPendingClose] = useState<(() => void) | null>(null);
  useEffect(() => {
    onDirtyChange?.(dirtyTabIds.size > 0);
  }, [dirtyTabIds.size, onDirtyChange]);

  function requestClose(targets: EditorTab[], close: () => void) {
    if (targets.some((tab) => dirtyTabIds.has(tab.id))) setPendingClose(() => close);
    else close();
  }

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const idPrefix = useId();

  const handleDirtyChange = useCallback((tabId: string, dirty: boolean) => {
    setDirtyTabIds((prev) => {
      const alreadyDirty = prev.has(tabId);
      if (dirty === alreadyDirty) return prev;
      const next = new Set(prev);
      if (dirty) next.add(tabId);
      else next.delete(tabId);
      return next;
    });
  }, []);

  useEffect(() => {
    const openIds = new Set(tabs.map((tab) => tab.id));
    setDirtyTabIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (openIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [tabs]);

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? tabs[tabs.length - 1] ?? null,
    [activeTabId, tabs],
  );
  const activeTabIndex = activeTab ? tabs.findIndex((tab) => tab.id === activeTab.id) : -1;

  if (!activeTab) return null;

  const canCloseOtherTabs = tabs.length > 1;
  const canCloseTabsToRight = activeTabIndex !== -1 && activeTabIndex < tabs.length - 1;

  const handleTabListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isRovingKey(event.key, "horizontal")) return;
    event.preventDefault();
    const next = nextRovingIndex({
      count: tabs.length,
      current: Math.max(0, activeTabIndex),
      key: event.key,
      wrap: true,
      orientation: "horizontal",
    });
    onSelectTab(tabs[next].id);
    requestAnimationFrame(() => tabRefs.current[next]?.focus());
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-background">
      <div className="@container flex h-control-xl shrink-0 items-center gap-1 border-b border-border-subtle bg-sidebar pr-1.5 pointer-coarse:h-14">
        <div
          role="tablist"
          aria-label="工作区标签"
          aria-orientation="horizontal"
          onKeyDown={handleTabListKeyDown}
          className="flex h-full min-w-0 flex-1 items-center gap-1 px-2 py-0.5"
        >
          {tabs.map((tab, index) => {
            const isActive = tab.id === activeTab.id;
            const isDirty = dirtyTabIds.has(tab.id);
            const label = tabLabel(tab);
            const title = tab.kind === "file" ? tab.path : label;
            const tabDomId = `${idPrefix}-tab-${index}`;
            const panelDomId = `${tabDomId}-panel`;

            return (
              <div
                key={tab.id}
                role="presentation"
                className={cn(
                  "group h-control-md min-w-0 max-w-56 items-center rounded-lg border motion-safe:transition-colors pointer-coarse:h-12",
                  isActive
                    ? "flex flex-auto"
                    : Math.abs(index - activeTabIndex) <= 1
                      ? "hidden flex-auto @lg:flex"
                      : "hidden",
                  isActive
                    ? "border-border-subtle bg-card text-foreground shadow-xs"
                    : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <button
                  ref={(element) => {
                    tabRefs.current[index] = element;
                  }}
                  id={tabDomId}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={panelDomId}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => onSelectTab(tab.id)}
                  title={isDirty ? title + "（未保存）" : title}
                  className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-l-lg pl-2.5 pr-1 text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  {tab.kind === "file" ? (
                    <FileGlyph presentation={resolveFilePresentation(tab)} />
                  ) : tab.kind === "browser" ? (
                    <Globe className="size-icon-sm" />
                  ) : (
                    <FileDiff className="size-icon-sm" />
                  )}
                  <span className="min-w-0 truncate font-medium">{label}</span>
                  {isDirty && (
                    <>
                      <span
                        className="size-1.5 shrink-0 rounded-full bg-primary"
                        aria-hidden="true"
                      />
                      <span className="sr-only">（未保存）</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => requestClose([tab], () => onCloseTab(tab.id))}
                  className={cn(
                    "mr-1 flex size-control-xs shrink-0 items-center justify-center rounded-md text-muted-foreground motion-safe:transition-opacity hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:size-control-touch",
                  )}
                  aria-label={`关闭 ${label}`}
                  title={`关闭 ${label}`}
                >
                  <X className="size-icon-xs" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="标签操作" title="标签操作">
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="chat-scroll max-h-dialog-max min-w-44 max-w-64 overflow-y-auto"
          >
            {tabs.map((tab) => (
              <DropdownMenuItem
                key={tab.id}
                onSelect={() => onSelectTab(tab.id)}
                className={cn(tab.id === activeTab.id && "bg-primary-soft text-primary")}
              >
                <span className="truncate" title={tab.kind === "file" ? tab.path : tabLabel(tab)}>
                  {tabLabel(tab)}
                </span>
                {dirtyTabIds.has(tab.id) && (
                  <span className="ms-auto text-2xs text-primary">未保存</span>
                )}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => requestClose([activeTab], () => onCloseTab(activeTab.id))}
            >
              关闭当前标签
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={!canCloseOtherTabs}
              onSelect={() =>
                requestClose(
                  tabs.filter((tab) => tab.id !== activeTab.id),
                  () => onCloseOtherTabs(activeTab.id),
                )
              }
            >
              关闭其他标签
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!canCloseTabsToRight}
              onSelect={() =>
                requestClose(tabs.slice(activeTabIndex + 1), () => onCloseTabsToRight(activeTab.id))
              }
            >
              关闭右侧标签
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => requestClose(tabs, onCloseAllTabs)}>
              关闭全部标签
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={hideLabel} onClick={onHide}>
              <PanelRightClose aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{hideLabel}</TooltipContent>
        </Tooltip>
      </div>

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {tabs.map((tab, index) => {
          const isActive = tab.id === activeTab.id;
          const tabDomId = `${idPrefix}-tab-${index}`;
          return (
            <div
              key={tab.id}
              id={`${tabDomId}-panel`}
              role="tabpanel"
              aria-labelledby={tabDomId}
              className={cn("min-h-0 min-w-0 flex-1 flex-col", isActive ? "flex" : "hidden")}
            >
              {tab.kind === "file" ? (
                <FileTabPane
                  active={active && isActive}
                  tab={tab}
                  projectPath={projectPath}
                  onDirtyChange={(dirty) => handleDirtyChange(tab.id, dirty)}
                />
              ) : isActive ? (
                children
              ) : null}
            </div>
          );
        })}
      </div>
      <ConfirmDialog
        open={Boolean(pendingClose)}
        title="还有文件未保存"
        description="部分修改尚未写入磁盘。关闭这些标签可能丢失修改。"
        confirmLabel="仍然关闭"
        cancelLabel="返回编辑"
        onConfirm={() => {
          pendingClose?.();
          setPendingClose(null);
        }}
        onCancel={() => setPendingClose(null)}
      />
    </div>
  );
}
