import * as React from "react";
import { PanelLeftClose, PanelLeftOpen, Plus, Search, Settings } from "lucide-react";
import type { ChatCategory, ChatSession } from "../../types";
import { useUIStore } from "../../stores/ui-store";
import { useChatFilesStore } from "../../stores/chat-files-store";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Separator } from "../ui/separator";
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

/** 会话行主按钮；文件夹与「更多」操作不参与 ↑↓ 会话导航（UI-23d）。 */
const SIDEBAR_ROW_SELECTOR = ".ai-session-item > button:first-child";
const LIST_NAV_KEYS = new Set(["ArrowUp", "ArrowDown", "Home", "End"]);

export interface SidebarProps {
  sessions: ChatSession[];
  categories?: ChatCategory[];
  activeSessionId: string | null;
  onActiveSessionChange: (id: string) => void;
  /** 在指定分类下新建会话。categoryId 为该分类的 id。 */
  onNewSessionInCategory?: (categoryId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  searchValue: string;
  onSearchChange: (value: string) => void;
  onOpenSettings: () => void;
  onCreateCategory?: (name: string, config?: ChatCategoryCreateConfig) => void;
  onRenameCategory?: (categoryId: string, name: string) => void;
  onDeleteCategory?: (categoryId: string) => void;
  onMoveSessionToCategory?: (sessionId: string, categoryId: string) => void;
  /** Footer slot (usage, settings). */
  footer?: React.ReactNode;
  loading?: boolean;
  error?: string;
  /** 错误显式重试（UI-25 登记遗留）；缺省时仅展示错误文案不渲染按钮。 */
  onRetry?: () => void;
  searchActive?: boolean;
}

/**
 * Collapsible conversation sidebar for the refactored Chat surface.
 *
 * 入口只负责组合：分类分组与展开持久化在 `sidebar/sidebar-state`，
 * 行呈现在 `SidebarConversationItem`，分类懒加载分页在 `SidebarCategoryGroup`。
 * Collapses to a 60px icon rail; the wide state shows search + a scrollable
 * conversation list with a clear selected-state.
 */
export function Sidebar({
  sessions,
  categories = [],
  activeSessionId,
  onActiveSessionChange,
  onNewSessionInCategory,
  onDeleteSession,
  searchValue,
  onSearchChange,
  onOpenSettings,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onMoveSessionToCategory,
  footer,
  loading,
  error,
  onRetry,
  searchActive = false,
}: SidebarProps) {
  const collapsed = useUIStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUIStore((s) => s.toggleSidebar);
  const openChatFiles = useChatFilesStore((state) => state.open);
  const filesTarget = useChatFilesStore((state) => state.target);
  const persistedExpandedCategoriesRef = React.useRef(loadExpandedCategories());
  const [expandedCategories, setExpandedCategories] = React.useState<Set<string>>(
    () => persistedExpandedCategoriesRef.current ?? new Set(),
  );
  const [categoryDialog, setCategoryDialog] = React.useState<
    { mode: "create"; category: null } | { mode: "rename"; category: ChatCategory } | null
  >(null);

  // 列表键盘导航（UI-23d）：搜索框 ArrowDown 进入会话列表；列表内 ↑↓/Home/End
  // 在会话行间移动焦点。Radix 菜单/分类展开等内层按键以 defaultPrevented 让路。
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

    // 仅在首次使用、没有持久化偏好时展开当前（或首个）分类。
    // 后续的会话刷新不能覆盖用户手动折叠的选择。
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
      if (next.has(categoryId)) {
        next.delete(categoryId);
      } else {
        next.add(categoryId);
      }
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
    return <CollapsedRail onExpand={toggleSidebar} onOpenSettings={onOpenSettings} />;
  }

  return (
    <div className="ai-sidebar-panel flex h-full w-full flex-col">
      {/* Header: collapse + new category（新建会话改到分类行内，可指定分类） */}
      <div className="ai-sidebar-command-row flex items-center gap-2 px-3 py-3">
        <Button variant="ghost" size="icon-sm" aria-label="收起侧边栏" onClick={toggleSidebar}>
          <PanelLeftClose className="h-4 w-4" />
        </Button>
        <div className="flex-1" />
        {onCreateCategory && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="ai-sidebar-new-category"
                aria-label="新建分类"
                onClick={() => setCategoryDialog({ mode: "create", category: null })}
              >
                <Plus className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">新建分类</TooltipContent>
          </Tooltip>
        )}
      </div>

      {/* Search */}
      <div className="px-3 pb-2">
        <div className="ai-sidebar-search relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="搜索会话"
            aria-label="搜索会话"
            className="h-9 pl-8 text-sm"
          />
        </div>
      </div>

      <Separator />

      {/* Conversation list */}
      <ScrollArea className="min-h-0 flex-1">
        <nav className="px-2 py-2" ref={navRef} onKeyDown={handleNavKeyDown} aria-label="会话导航">
          {loading && (
            <ul className="space-y-1">
              {Array.from({ length: 6 }).map((_, i) => (
                <li key={i} className="h-9 animate-pulse rounded-md bg-secondary" />
              ))}
            </ul>
          )}
          {!loading && error && (
            <div className="flex flex-col items-center gap-2 px-2 py-8 text-center">
              <p className="ai-session-search-error text-xs" title={error}>
                搜索失败，请重试
              </p>
              {onRetry && (
                <Button variant="outline" size="sm" onClick={onRetry}>
                  重试
                </Button>
              )}
            </div>
          )}
          {!loading && !error && sessions.length === 0 && (
            <p className="px-2 py-8 text-center text-xs text-muted-foreground">
              {searchValue ? "没有匹配的会话" : "暂无会话"}
            </p>
          )}
          {searchActive ? (
            <section className="ai-session-search-results" aria-label="会话搜索结果">
              <div className="ai-session-search-results-header">
                <Search className="h-3.5 w-3.5" />
                <span>搜索结果</span>
                <span className="ai-session-search-results-count">{sessions.length}</span>
              </div>
              <ul className="space-y-1">
                {sessions.map((session) => (
                  <SidebarConversationItem
                    key={session.id}
                    session={session}
                    isRunning={visibleRunningSessionIds.has(session.id)}
                    active={session.id === activeSessionId}
                    searchQuery={searchValue}
                    categoryLabel={
                      categories.find((category) => category.id === session.category)?.name ??
                      (session.category ? session.category : undefined)
                    }
                    onSelect={() => onActiveSessionChange(session.id)}
                    categories={categories}
                    onMoveSessionToCategory={onMoveSessionToCategory}
                    onDeleteSession={onDeleteSession}
                    filesActive={filesTarget?.sessionId === session.id}
                    onOpenFiles={
                      session.category
                        ? () => {
                            // 仅跨会话时切换：selectSession 会无条件清空输入草稿/
                            // 附件/编辑态，对当前会话的重复选择是意外丢失。
                            if (session.id !== activeSessionId) {
                              onActiveSessionChange(session.id);
                            }
                            openChatFiles(session.category, session.id);
                          }
                        : undefined
                    }
                  />
                ))}
              </ul>
            </section>
          ) : (
            <div className="ai-category-list space-y-2">
              {groupedCategories.map((group) => {
                const expanded = expandedCategories.has(group.id);
                return (
                  <SidebarCategoryGroup
                    key={group.id}
                    category={categories.find((category) => category.id === group.id) ?? null}
                    label={group.label}
                    color={group.color}
                    icon={group.icon}
                    total={group.total}
                    initialSessions={group.sessions}
                    expanded={expanded}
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
                );
              })}
            </div>
          )}
        </nav>
      </ScrollArea>

      {footer && (
        <>
          <Separator />
          <div className="ai-sidebar-footer flex items-center gap-1 px-3 py-2">{footer}</div>
        </>
      )}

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
  onOpenSettings,
}: {
  onExpand: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <div className="ai-sidebar-panel ai-sidebar-rail flex h-full w-full flex-col items-center gap-2 py-3">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="展开侧边栏" onClick={onExpand}>
            <PanelLeftOpen className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">展开侧边栏</TooltipContent>
      </Tooltip>
      <div className="flex-1" />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="设置" onClick={onOpenSettings}>
            <Settings className="h-4 w-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">设置</TooltipContent>
      </Tooltip>
    </div>
  );
}
