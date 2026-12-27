import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { MoreHorizontal, X } from "lucide-react";
import { FileGlyph, resolveFilePresentation } from "../file-icons";
import { FileTabPane } from "./file-viewer/FileTabPane";
import type { EditorTab } from "../hooks/useProjectPanels";
import { cn } from "../lib/cn";
import { isRovingKey, nextRovingIndex } from "../lib/roving-index";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

type OpenFileTab = Extract<EditorTab, { kind: "file" }>;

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
}: {
  tabs: OpenFileTab[];
  activeTabId: string | null;
  projectPath: string;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onCloseOtherTabs: (tabId: string) => void;
  onCloseTabsToRight: (tabId: string) => void;
  onCloseAllTabs: () => void;
  onHide: () => void;
  hideLabel?: string;
}) {
  const [dirtyTabIds, setDirtyTabIds] = useState<ReadonlySet<string>>(new Set());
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
  const activeTabKey = activeTab?.id ?? null;
  const activeTabIndex = activeTab ? tabs.findIndex((tab) => tab.id === activeTab.id) : -1;

  useEffect(() => {
    if (activeTabIndex >= 0) {
      tabRefs.current[activeTabIndex]?.scrollIntoView({ inline: "nearest", block: "nearest" });
    }
  }, [activeTabKey, activeTabIndex]);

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
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-background">
      <div className="flex h-control-xl shrink-0 items-center gap-1 border-b border-border-subtle bg-sidebar pr-1.5 pointer-coarse:h-14">
        <div
          role="tablist"
          aria-label="打开的文件"
          aria-orientation="horizontal"
          onKeyDown={handleTabListKeyDown}
          className="chat-scroll flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2 py-0.5"
        >
          {tabs.map((tab, index) => {
            const isActive = tab.id === activeTab.id;
            const isDirty = dirtyTabIds.has(tab.id);
            const presentation = resolveFilePresentation({ name: tab.name, path: tab.path });
            const tabDomId = `${idPrefix}-tab-${index}`;
            const panelDomId = `${tabDomId}-panel`;

            return (
              <div
                key={tab.id}
                role="presentation"
                className={cn(
                  "group flex h-control-md shrink-0 items-center rounded-lg border transition-colors pointer-coarse:h-12",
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
                  title={isDirty ? `${tab.path}（未保存）` : tab.path}
                  className="flex h-full min-w-0 max-w-44 items-center gap-1.5 rounded-l-lg pl-2.5 pr-1 text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <FileGlyph presentation={presentation} />
                  <span className="min-w-0 truncate font-medium">{tab.name}</span>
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
                  onClick={() => onCloseTab(tab.id)}
                  className={cn(
                    "mr-1 flex size-control-xs shrink-0 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:size-control-touch",
                    "opacity-100 hover-capable:opacity-0 hover-capable:group-hover:opacity-100 hover-capable:group-focus-within:opacity-100",
                    (isActive || isDirty) && "!opacity-100",
                  )}
                  aria-label={`关闭 ${tab.name}`}
                  title={`关闭 ${tab.name}`}
                >
                  <X className="size-3" aria-hidden="true" />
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
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuItem onSelect={() => onCloseTab(activeTab.id)}>
              关闭当前标签
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={!canCloseOtherTabs}
              onSelect={() => onCloseOtherTabs(activeTab.id)}
            >
              关闭其他标签
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!canCloseTabsToRight}
              onSelect={() => onCloseTabsToRight(activeTab.id)}
            >
              关闭右侧标签
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onCloseAllTabs}>关闭全部标签</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={hideLabel} onClick={onHide}>
              <X aria-hidden="true" />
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
              <FileTabPane
                active={isActive}
                tab={tab}
                projectPath={projectPath}
                onDirtyChange={(dirty) => handleDirtyChange(tab.id, dirty)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
