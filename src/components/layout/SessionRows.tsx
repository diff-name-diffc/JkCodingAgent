import { memo, type ReactNode } from "react";
import { VirtualList } from "../ui/virtual-list";
import { FolderOpen, Folder, LoaderCircle, MoreHorizontal, Trash2 } from "lucide-react";
import type { ChatCategory, ChatSession } from "../../types";
import { useKernelThreadStore } from "../../kernel/thread-store";
import { useUIStore } from "../../stores/ui-store";
import { formatRelativeTime } from "../../utils/format";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

interface Actions {
  categories?: ChatCategory[];
  query: string;
  select: (session: ChatSession) => void;
  remove: (id: string) => void;
  move: (args: { threadId: string; categoryId: string }) => void;
}

const SessionRow = memo(function SessionRow({
  session,
  active,
  query,
  categories,
  select,
  move,
  remove,
}: Actions & { session: ChatSession; active: boolean }) {
  const running = useKernelThreadStore(
    (state) => state.threads[session.id]?.running ?? session.isRunning,
  );
  const title = session.title.trim() || "新对话";
  const name = categories?.find((c) => c.id === session.category)?.name;
  const start = query.trim()
    ? title.toLocaleLowerCase().indexOf(query.trim().toLocaleLowerCase())
    : -1;
  const end = start + query.trim().length;
  return (
    <div
      className={cn(
        "flex min-h-14 min-w-0 items-center gap-1 rounded-lg border pe-1 ps-3",
        active
          ? "border-primary-border bg-surface-selected shadow-xs"
          : "border-transparent hover:bg-surface-hover/70 focus-within:bg-muted",
      )}
    >
      <button
        type="button"
        data-sidebar-session-row="true"
        aria-current={active ? "page" : undefined}
        onClick={() => select(session)}
        className="flex min-w-0 flex-1 flex-col gap-1 rounded-md py-2 text-left focus-visible:outline-2 focus-visible:outline-ring"
        title={title}
      >
        <span
          className={cn(
            "w-full truncate text-sm font-medium",
            active ? "font-semibold text-foreground" : "text-foreground-secondary",
          )}
        >
          {start < 0 ? (
            title
          ) : (
            <>
              {title.slice(0, start)}
              <mark className="rounded-xs bg-primary-soft px-0.5 font-semibold text-link">
                {title.slice(start, end)}
              </mark>
              {title.slice(end)}
            </>
          )}
        </span>
        <span className="flex w-full items-center gap-2 text-2xs text-muted-foreground">
          {running && (
            <LoaderCircle
              className="size-icon-sm shrink-0 text-primary motion-safe:animate-spin"
              aria-label="运行中"
            />
          )}
          {categories && <span className="truncate">{name || "未分类"}</span>}
          <span className="shrink-0 tabular-nums">{formatRelativeTime(session.updatedAt)}</span>
        </span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`打开「${title}」会话操作`}
            className="text-muted-foreground hover:bg-surface-elevated"
          >
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          {categories && (
            <>
              <DropdownMenuItem onSelect={() => useUIStore.getState().showSessionFiles(session.id)}>
                <FolderOpen aria-hidden />
                查看会话文件
              </DropdownMenuItem>
              {categories.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>移动到分类</DropdownMenuLabel>
                  {categories.map((category) => (
                    <DropdownMenuItem
                      key={category.id}
                      disabled={session.category === category.id}
                      onSelect={() => move({ threadId: session.id, categoryId: category.id })}
                    >
                      <Folder aria-hidden />
                      <span className="min-w-0 truncate">{category.name}</span>
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => remove(session.id)}
          >
            <Trash2 aria-hidden />
            删除会话
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
});

export function SessionRows({
  rows,
  activeId,
  children,
  ...actions
}: Actions & { rows: ChatSession[]; activeId?: string; children?: ReactNode }) {
  return (
    <VirtualList
      rows={rows}
      rowKey={(s) => s.id}
      label="会话列表"
      renderRow={(session) => (
        <SessionRow {...actions} session={session} active={activeId === session.id} />
      )}
    >
      {children}
    </VirtualList>
  );
}
