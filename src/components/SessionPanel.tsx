import { useState, useEffect, useMemo, useCallback, useRef, memo } from "react";
import { Search, Plus, Trash2, LoaderCircle, MoreHorizontal, X } from "lucide-react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { useKernelThreadStore } from "../kernel/thread-store";
import type { Project } from "../types";
import { formatRelativeTime } from "../utils/format";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { BranchBar } from "./task-panel/BranchBar";
import { moveListFocus } from "../lib/list-focus";
import { cn } from "../lib/cn";
import {
  flattenSessionPages,
  useCreateProjectSession,
  useDeleteProjectSession,
  useProjectSessionsQuery,
  useSessionListEventMerge,
  useSessionSearchQuery,
} from "../hooks/use-session-queries";

const SESSION_ROW_SELECTOR = '[data-project-session-row="true"]';
const LIST_NAV_KEYS = new Set(["ArrowUp", "ArrowDown", "Home", "End"]);

const SessionRow = memo(function SessionRow({
  id,
  title,
  updatedAt,
  isActive,
  isRunning,
  onSelect,
  onDelete,
}: {
  id: string;
  title: string;
  updatedAt: string;
  isActive: boolean;
  isRunning: boolean;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <li
      className={cn(
        "group relative flex min-h-11 items-center rounded-lg transition-colors",
        isActive
          ? "bg-surface-selected text-foreground"
          : "text-foreground-secondary hover:bg-muted hover:text-foreground",
      )}
    >
      <button
        type="button"
        data-project-session-row="true"
        className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-2.5 py-2 pr-9 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        onClick={() => onSelect(id)}
        aria-current={isActive ? "page" : undefined}
        title={title}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-xs font-medium leading-4 text-foreground">
            {title}
          </span>
          {isRunning && (
            <span className="inline-flex shrink-0 items-center gap-1 text-2xs font-medium text-primary">
              <LoaderCircle
                className="size-3 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              运行中
            </span>
          )}
        </span>
        <span className="text-2xs leading-4 text-muted-foreground tabular-nums">
          {formatRelativeTime(updatedAt)}
        </span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn(
              "absolute right-1.5 top-1/2 flex size-control-sm pointer-coarse:size-control-touch -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-background data-[state=open]:text-foreground data-[state=open]:opacity-100",
              "opacity-100 hover-capable:opacity-0 hover-capable:group-hover:opacity-100 hover-capable:group-focus-within:opacity-100",
              isActive && "!opacity-100",
            )}
            aria-label={`会话 ${title} 的更多操作`}
          >
            <MoreHorizontal className="size-3.5" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => onDelete(id)}
            className="text-destructive focus:text-destructive"
          >
            <Trash2 aria-hidden="true" />
            删除会话
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
});

export function SessionPanel({
  project,
  activeSessionId,
  onSelectSession,
}: {
  project: Project;
  activeSessionId: string | null;
  onSelectSession: (id: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const creatingSessionRef = useRef(false);
  const activeSessionIdRef = useRef(activeSessionId);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const initialSyncProjectRef = useRef<string | null>(null);
  activeSessionIdRef.current = activeSessionId;

  useSessionListEventMerge({ kind: "project", projectId: project.id });
  const sessionsQuery = useProjectSessionsQuery(project.id);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = sessionsQuery;
  const sessions = useMemo(() => flattenSessionPages(sessionsQuery.data), [sessionsQuery.data]);
  const { mutateAsync: createProjectSession } = useCreateProjectSession();
  const { mutateAsync: deleteProjectSession } = useDeleteProjectSession();
  const searchQuery = useSessionSearchQuery({
    query: debouncedQuery,
    kind: "project",
    projectId: project.id,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 260);
    return () => window.clearTimeout(timer);
  }, [query]);

  const handleNewSession = useCallback(async (): Promise<boolean> => {
    if (creatingSessionRef.current) return false;
    creatingSessionRef.current = true;
    setCreating(true);
    try {
      const newSession = await createProjectSession({
        projectId: project.id,
        projectPath: project.path,
        title: "新会话",
      });
      onSelectSession(newSession.id);
      return true;
    } catch (err) {
      console.error("创建会话失败:", err);
      return false;
    } finally {
      creatingSessionRef.current = false;
      setCreating(false);
    }
  }, [createProjectSession, onSelectSession, project.id, project.path]);

  useEffect(() => {
    if (!sessionsQuery.isSuccess) return;
    if (initialSyncProjectRef.current === project.id) return;
    initialSyncProjectRef.current = project.id;
    const currentSessionId = activeSessionIdRef.current;
    if (sessions.length > 0) {
      if (!currentSessionId || !sessions.some((session) => session.id === currentSessionId)) {
        onSelectSession(sessions[0].id);
      }
    } else {
      void handleNewSession().then((ok) => {
        if (!ok) initialSyncProjectRef.current = null;
      });
    }
  }, [sessionsQuery.isSuccess, sessions, project.id, onSelectSession, handleNewSession]);

  useEffect(() => {
    if (!sentinelRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const kernelThreads = useKernelThreadStore((s) => s.threads);
  const runningSessionIds = useMemo(() => {
    const running = new Set<string>();
    for (const session of sessions) {
      if (kernelThreads[session.id]?.running) running.add(session.id);
    }
    return running;
  }, [kernelThreads, sessions]);

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const handleDeleteSession = useCallback(
    async (id: string) => {
      const ok = await confirm("确定永久删除这个会话吗？", {
        title: "删除会话",
        kind: "warning",
      });
      if (!ok) return;

      try {
        await deleteProjectSession({ sessionId: id, projectId: project.id });
        useKernelThreadStore.getState().removeThread(id);
        const remaining = sessionsRef.current.filter((session) => session.id !== id);
        if (activeSessionIdRef.current === id) {
          onSelectSession(remaining[0]?.id ?? null);
        }
        if (remaining.length === 0) await handleNewSession();
      } catch (err) {
        console.error("删除会话失败:", err);
      }
    },
    [deleteProjectSession, project.id, onSelectSession, handleNewSession],
  );

  const handleSelect = useCallback((id: string) => onSelectSession(id), [onSelectSession]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const handleSearchKeyDown = useCallback((event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (moveListFocus(listRef.current, event.key, { selector: SESSION_ROW_SELECTOR })) {
      event.preventDefault();
    }
  }, []);
  const handleListKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || !LIST_NAV_KEYS.has(event.key)) return;
    if (moveListFocus(listRef.current, event.key, { selector: SESSION_ROW_SELECTOR })) {
      event.preventDefault();
    }
  }, []);

  const trimmedQuery = query.trim();
  const hasSearchQuery = trimmedQuery.length > 0;
  const searchPending = hasSearchQuery && trimmedQuery !== debouncedQuery.trim();
  const searchResults = hasSearchQuery ? (searchQuery.data ?? null) : null;
  const searching = hasSearchQuery && !searchResults && (searchPending || searchQuery.isFetching);
  const searchError =
    hasSearchQuery && !searchPending && !searchResults && searchQuery.error
      ? String(searchQuery.error)
      : null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className="px-3 pb-2 pt-3">
        <Button
          size="sm"
          className="w-full justify-start"
          onClick={() => void handleNewSession()}
          disabled={creating}
        >
          {creating ? (
            <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : (
            <Plus aria-hidden="true" />
          )}
          {creating ? "创建中…" : "新建会话"}
        </Button>
      </div>

      <div className="px-3 pb-2.5">
        <div className="flex h-control-lg pointer-coarse:h-12 items-center rounded-md border border-control-border bg-input px-2.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
          {searching ? (
            <LoaderCircle
              className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : (
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <input
            aria-label="搜索项目会话"
            placeholder="搜索会话…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            className="h-full min-w-0 flex-1 bg-transparent px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground"
          />
          {query && (
            <button
              type="button"
              aria-label="清除会话搜索"
              onClick={() => setQuery("")}
              className="flex size-control-xs pointer-coarse:size-control-touch shrink-0 items-center justify-center rounded-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="px-2.5 pb-2.5">
        <BranchBar projectPath={project.path} />
      </div>

      <div
        className="chat-scroll min-h-0 flex-1 overflow-y-auto border-t border-border-subtle px-2 py-2"
        ref={listRef}
        onKeyDown={handleListKeyDown}
        role="region"
        aria-label="会话列表"
      >
        {hasSearchQuery && searchPending && searchResults && (
          <p className="px-2 pb-1 text-2xs text-muted-foreground" role="status">
            正在更新筛选结果…
          </p>
        )}

        {hasSearchQuery ? (
          searching ? (
            <div className="px-2 py-8 text-center text-xs text-muted-foreground" role="status">
              正在搜索…
            </div>
          ) : searchError ? (
            <div
              className="m-1 rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-center"
              role="alert"
            >
              <p className="text-xs font-medium text-destructive">搜索失败</p>
              <p
                className="mt-1 line-clamp-3 break-all text-2xs text-muted-foreground"
                title={searchError}
              >
                {searchError}
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-2.5"
                onClick={() => void searchQuery.refetch()}
              >
                重新搜索
              </Button>
            </div>
          ) : searchResults?.length === 0 ? (
            <div className="px-2 py-8 text-center text-xs text-muted-foreground">
              没有找到匹配的会话
            </div>
          ) : (
            <ul className="space-y-0.5" role="list" aria-label="搜索结果">
              {searchResults?.map((r) => (
                <SessionRow
                  key={r.sessionId}
                  id={r.sessionId}
                  title={r.sessionTitle}
                  updatedAt={r.updatedAt}
                  isActive={activeSessionId === r.sessionId}
                  isRunning={runningSessionIds.has(r.sessionId)}
                  onSelect={handleSelect}
                  onDelete={(id) => void handleDeleteSession(id)}
                />
              ))}
            </ul>
          )
        ) : sessionsQuery.isError && sessions.length === 0 ? (
          <div
            className="m-1 rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-center"
            role="alert"
          >
            <p className="text-xs font-medium text-destructive">会话列表加载失败</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-2.5"
              onClick={() => void sessionsQuery.refetch()}
            >
              重试
            </Button>
          </div>
        ) : sessions.length === 0 && !sessionsQuery.isLoading ? (
          <div className="px-2 py-8 text-center">
            <p className="text-xs text-muted-foreground">还没有会话</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => void handleNewSession()}
            >
              新建会话
            </Button>
          </div>
        ) : (
          <>
            <ul className="space-y-0.5" role="list" aria-label="会话">
              {sessions.map((session) => (
                <SessionRow
                  key={session.id}
                  id={session.id}
                  title={session.title}
                  updatedAt={session.updatedAt}
                  isActive={activeSessionId === session.id}
                  isRunning={Boolean(session.isRunning) || runningSessionIds.has(session.id)}
                  onSelect={handleSelect}
                  onDelete={(id) => void handleDeleteSession(id)}
                />
              ))}
            </ul>
            {hasNextPage && <div ref={sentinelRef} className="h-px w-full" aria-hidden="true" />}
            {isFetchingNextPage && (
              <p className="py-2 text-center text-2xs text-muted-foreground" role="status">
                加载更多会话…
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
