import * as React from "react";
import { FolderPlus, PanelLeftClose, PanelLeftOpen, Search, SquarePen, X } from "lucide-react";
import type { ChatCategory, ChatSession } from "../../types";
import { useUIStore } from "../../stores/ui-store";
import { SidebarLayoutOverrideContext } from "./sidebar-layout-context";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { ChatNewCategoryDialog, type ChatCategoryCreateConfig } from "../ChatNewCategoryDialog";
import { useKernelThreadStore } from "../../kernel/thread-store";
import {
  groupSessionsByCategory,
  loadExpandedCategories,
  saveExpandedCategories,
  UNCATEGORIZED_CATEGORY,
} from "./sidebar/sidebar-state";
import { SidebarConversationItem } from "./sidebar/SidebarConversationItem";
import { SidebarCategoryGroup } from "./sidebar/SidebarCategoryGroup";
import { moveListFocus } from "../../lib/list-focus";

const SIDEBAR_ROW_SELECTOR = '[data-sidebar-session-row="true"]';
const LIST_NAV_KEYS = new Set(["ArrowUp", "ArrowDown", "Home", "End"]);

export interface SidebarProps {
  sessions: ChatSession[];
  categories?: ChatCategory[];
  activeSessionId: string | null;
  onActiveSessionChange: (id: string) => void;
  onNewConversation?: () => void;
  onNewSessionInCategory?: (categoryId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  searchValue: string;
  onSearchChange: (value: string) => void;
  onCreateCategory?: (name: string, config?: ChatCategoryCreateConfig) => void;
  onRenameCategory?: (categoryId: string, name: string) => void;
  onDeleteCategory?: (categoryId: string) => void;
  onMoveSessionToCategory?: (sessionId: string, categoryId: string) => void;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  searchActive?: boolean;
}

export function Sidebar({
  sessions,
  categories = [],
  activeSessionId,
  onActiveSessionChange,
  onNewConversation,
  onNewSessionInCategory,
  onDeleteSession,
  searchValue,
  onSearchChange,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onMoveSessionToCategory,
  loading,
  error,
  onRetry,
  searchActive = false,
}: SidebarProps) {
  const storeCollapsed = useUIStore((s) => s.sidebarCollapsed);
  const storeToggleSidebar = useUIStore((s) => s.toggleSidebar);
  const layoutOverride = React.useContext(SidebarLayoutOverrideContext);
  const collapsed = layoutOverride ? layoutOverride.collapsed : storeCollapsed;
  const toggleSidebar = layoutOverride ? layoutOverride.onToggle : storeToggleSidebar;
  const persistedExpandedCategoriesRef = React.useRef(loadExpandedCategories());
  const [expandedCategories, setExpandedCategories] = React.useState<Set<string>>(
    () => persistedExpandedCategoriesRef.current ?? new Set(),
  );
  const [categoryDialog, setCategoryDialog] = React.useState<
    { mode: "create"; category: null } | { mode: "rename"; category: ChatCategory } | null
  >(null);

  const navRef = React.useRef<HTMLElement | null>(null);
  const handleSearchKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (moveListFocus(navRef.current, event.key, { selector: SIDEBAR_ROW_SELECTOR })) {
      event.preventDefault();
    }
  }, []);
  const handleNavKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || !LIST_NAV_KEYS.has(event.key)) return;
    if (moveListFocus(navRef.current, event.key, { selector: SIDEBAR_ROW_SELECTOR })) {
      event.preventDefault();
    }
  }, []);

  const groupedCategories = React.useMemo(
    () => groupSessionsByCategory(sessions, categories),
    [categories, sessions],
  );
  const kernelThreads = useKernelThreadStore((s) => s.threads);
  const visibleRunningSessionIds = React.useMemo(() => {
    const running = new Set<string>();
    for (const session of sessions) {
      if (kernelThreads[session.id]?.running) running.add(session.id);
    }
    return running;
  }, [kernelThreads, sessions]);

  React.useEffect(() => {
    if (
      persistedExpandedCategoriesRef.current !== null ||
      searchActive ||
      groupedCategories.length === 0
    ) {
      return;
    }
    persistedExpandedCategoriesRef.current = new Set();
    setExpandedCategories((current) => {
      const activeGroup = groupedCategories.find((group) =>
        group.sessions.some((session) => session.id === activeSessionId),
      );
      const targetId = activeGroup?.id ?? groupedCategories[0]?.id;
      if (!targetId || current.has(targetId)) return current;
      const next = new Set(current).add(targetId);
      saveExpandedCategories(next);
      return next;
    });
  }, [activeSessionId, groupedCategories, searchActive]);

  const toggleCategory = React.useCallback((categoryId: string) => {
    setExpandedCategories((current) => {
      const next = new Set(current);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      saveExpandedCategories(next);
      return next;
    });
  }, []);

  const handleCategorySubmit = React.useCallback(
    (name: string, config?: ChatCategoryCreateConfig) => {
      if (categoryDialog?.mode === "rename") {
        onRenameCategory?.(categoryDialog.category.id, name);
      } else {
        onCreateCategory?.(name, config);
      }
      setCategoryDialog(null);
    },
    [categoryDialog, onCreateCategory, onRenameCategory],
  );

  if (collapsed) {
    return <CollapsedRail onExpand={toggleSidebar} onNewConversation={onNewConversation} />;
  }

  return (
    <div className="flex h-full w-full min-w-0 flex-col bg-sidebar">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-3">
        <span className="px-1 text-xs font-semibold text-foreground">会话</span>
        <div className="flex items-center gap-1">
          {onCreateCategory && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="新建分类"
                  onClick={() => setCategoryDialog({ mode: "create", category: null })}
                >
                  <FolderPlus aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">新建分类</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="收起侧边栏"
                onClick={toggleSidebar}
              >
                <PanelLeftClose aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">收起侧边栏（⌘B）</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div className="space-y-2.5 px-3 pb-3">
        {onNewConversation && (
          <Button className="w-full justify-start" size="sm" onClick={onNewConversation}>
            <SquarePen aria-hidden="true" />
            新对话
          </Button>
        )}
        <div className="flex h-control-lg pointer-coarse:h-12 items-center rounded-md border border-control-border bg-input px-2.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
          <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="搜索会话"
            aria-label="搜索会话"
            className="h-full min-w-0 flex-1 bg-transparent px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground"
          />
          {searchValue && (
            <button
              type="button"
              aria-label="清除会话搜索"
              onClick={() => onSearchChange("")}
              className="flex size-control-xs pointer-coarse:size-control-touch shrink-0 items-center justify-center rounded-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1 border-t border-border-subtle">
        <nav
          className="px-2 py-2.5"
          ref={navRef}
          onKeyDown={handleNavKeyDown}
          aria-label="会话导航"
        >
          {loading && (
            <div role="status" aria-label="正在加载会话" className="space-y-1.5 px-1 py-1">
              <span className="sr-only">正在加载会话…</span>
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-11 animate-pulse rounded-lg bg-muted" />
              ))}
            </div>
          )}

          {!loading && error && (
            <div
              className="mx-1 rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-center"
              role="alert"
            >
              <p className="text-xs font-medium text-destructive">会话加载失败</p>
              <p
                className="mt-1 line-clamp-3 break-all text-2xs leading-4 text-muted-foreground"
                title={error}
              >
                {error}
              </p>
              {onRetry && (
                <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
                  重试
                </Button>
              )}
            </div>
          )}

          {!loading &&
            !error &&
            sessions.length === 0 &&
            (Boolean(searchValue) || groupedCategories.length === 0) && (
              <div className="px-3 py-10 text-center">
                <p className="text-xs text-muted-foreground">
                  {searchValue ? `没有找到包含“${searchValue}”的会话` : "还没有会话"}
                </p>
                {!searchValue && onNewConversation && (
                  <Button variant="outline" size="sm" className="mt-3" onClick={onNewConversation}>
                    开始新对话
                  </Button>
                )}
              </div>
            )}

          {!error && searchActive ? (
            <section aria-label="会话搜索结果">
              <div className="mb-1.5 flex items-center gap-1.5 px-2 text-2xs font-medium text-muted-foreground">
                <Search className="size-3" aria-hidden="true" />
                <span>搜索结果</span>
                <Badge variant="neutral" className="ml-auto px-1.5 py-0 text-2xs tabular-nums">
                  {sessions.length}
                </Badge>
              </div>
              <ul className="space-y-0.5">
                {sessions.map((session) => (
                  <SidebarConversationItem
                    key={session.id}
                    session={session}
                    isRunning={visibleRunningSessionIds.has(session.id)}
                    active={session.id === activeSessionId}
                    searchQuery={searchValue}
                    categoryLabel={
                      categories.find((category) => category.id === session.category)?.name ??
                      (session.category || undefined)
                    }
                    onSelect={() => onActiveSessionChange(session.id)}
                    categories={categories}
                    onMoveSessionToCategory={onMoveSessionToCategory}
                    onDeleteSession={onDeleteSession}
                    filesActive={false}
                  />
                ))}
              </ul>
            </section>
          ) : !loading && !error ? (
            <div className="space-y-2">
              {groupedCategories.map((group) => (
                <SidebarCategoryGroup
                  key={group.id}
                  category={categories.find((category) => category.id === group.id) ?? null}
                  label={group.label}
                  color={group.color}
                  icon={group.icon}
                  total={group.total}
                  initialSessions={group.sessions}
                  expanded={expandedCategories.has(group.id)}
                  activeSessionId={activeSessionId}
                  onToggle={() => toggleCategory(group.id)}
                  onSelectSession={onActiveSessionChange}
                  categories={categories}
                  onNewSession={
                    group.id !== UNCATEGORIZED_CATEGORY && onNewSessionInCategory
                      ? () => onNewSessionInCategory(group.id)
                      : undefined
                  }
                  onRenameCategory={
                    onRenameCategory
                      ? (category) => setCategoryDialog({ mode: "rename", category })
                      : undefined
                  }
                  onDeleteCategory={onDeleteCategory}
                  onMoveSessionToCategory={onMoveSessionToCategory}
                  onDeleteSession={onDeleteSession}
                />
              ))}
            </div>
          ) : null}
        </nav>
      </ScrollArea>

      <ChatNewCategoryDialog
        open={Boolean(categoryDialog)}
        initialName={categoryDialog?.category?.name ?? ""}
        title={categoryDialog?.mode === "rename" ? "重命名分类" : "新建分类"}
        confirmLabel={categoryDialog?.mode === "rename" ? "保存" : "创建"}
        showAgentConfig={categoryDialog?.mode === "create"}
        onSubmit={handleCategorySubmit}
        onClose={() => setCategoryDialog(null)}
      />
    </div>
  );
}

function CollapsedRail({
  onExpand,
  onNewConversation,
}: {
  onExpand: () => void;
  onNewConversation?: () => void;
}) {
  return (
    <div className="flex h-full w-full flex-col items-center gap-1.5 py-3">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="展开侧边栏" onClick={onExpand}>
            <PanelLeftOpen aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">展开侧边栏（⌘B）</TooltipContent>
      </Tooltip>
      {onNewConversation && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="新对话" onClick={onNewConversation}>
              <SquarePen aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">新对话</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
