import * as React from "react";
import { FolderOpen, Folder, LoaderCircle, MoreHorizontal, Trash2 } from "lucide-react";
import type { ChatCategory, ChatSession } from "../../../types";
import { formatRelativeTime } from "../../../utils/format";
import { cn } from "../../../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../ui/dropdown-menu";

export interface SidebarConversationItemProps {
  session: ChatSession;
  isRunning: boolean;
  active: boolean;
  categoryLabel?: string;
  searchQuery?: string;
  categories?: ChatCategory[];
  onMoveSessionToCategory?: (sessionId: string, categoryId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  onOpenFiles?: () => void;
  filesActive?: boolean;
  onSelect: () => void;
}

const MENU_ITEM_CLASS = "text-xs leading-5";

export const SidebarConversationItem = React.memo(function SidebarConversationItem({
  session,
  isRunning,
  active,
  categoryLabel,
  searchQuery,
  categories,
  onMoveSessionToCategory,
  onDeleteSession,
  onOpenFiles,
  filesActive = false,
  onSelect,
}: SidebarConversationItemProps) {
  const trimmedTitle = session.title.trim() || "新对话";
  const hasMoveTargets = Boolean(categories?.length && onMoveSessionToCategory);
  const hasMenu = Boolean(onOpenFiles || hasMoveTargets || onDeleteSession);

  return (
    <li
      className={cn(
        "group relative flex min-h-11 items-center rounded-lg transition-colors",
        active
          ? "bg-surface-selected text-foreground"
          : "text-foreground-secondary hover:bg-muted hover:text-foreground",
      )}
    >
      {active && (
        <span
          aria-hidden="true"
          className="absolute bottom-2 left-0 top-2 w-0.5 rounded-full bg-primary"
        />
      )}
      <button
        type="button"
        data-sidebar-session-row="true"
        onClick={onSelect}
        title={trimmedTitle}
        aria-current={active ? "page" : undefined}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {isRunning && (
          <LoaderCircle
            className="size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
            aria-label="运行中"
          />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-xs font-medium leading-4 text-foreground">
            <HighlightedSessionTitle title={trimmedTitle} query={searchQuery} />
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-2xs leading-4 text-muted-foreground">
            <span className="shrink-0 tabular-nums">{formatRelativeTime(session.updatedAt)}</span>
            {categoryLabel && (
              <span className="truncate rounded-xs bg-background/60 px-1 text-2xs text-muted-foreground">
                {categoryLabel}
              </span>
            )}
          </span>
        </span>
      </button>

      {hasMenu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`打开「${trimmedTitle}」会话操作`}
              className={cn(
                "mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-all hover:bg-background/80 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-background data-[state=open]:text-foreground data-[state=open]:opacity-100",
                "opacity-100 hover-capable:opacity-0 hover-capable:group-hover:opacity-100 hover-capable:group-focus-within:opacity-100",
                filesActive && "!opacity-100",
              )}
            >
              <MoreHorizontal className="size-3.5" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            {onOpenFiles && (
              <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={onOpenFiles}>
                <FolderOpen aria-hidden="true" />
                {filesActive ? "返回会话（文件面板已打开）" : "查看分类文件"}
              </DropdownMenuItem>
            )}
            {hasMoveTargets && (
              <>
                {onOpenFiles && <DropdownMenuSeparator />}
                <DropdownMenuLabel>移动到分类</DropdownMenuLabel>
                {categories!.map((category) => (
                  <DropdownMenuItem
                    key={category.id}
                    className={MENU_ITEM_CLASS}
                    disabled={session.category === category.id}
                    onSelect={() => onMoveSessionToCategory?.(session.id, category.id)}
                  >
                    <Folder aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{category.name}</span>
                    {session.category === category.id && (
                      <span className="text-2xs text-muted-foreground">当前</span>
                    )}
                  </DropdownMenuItem>
                ))}
              </>
            )}
            {onDeleteSession && (
              <>
                {(onOpenFiles || hasMoveTargets) && <DropdownMenuSeparator />}
                <DropdownMenuItem
                  className={cn(MENU_ITEM_CLASS, "text-destructive focus:text-destructive")}
                  onSelect={() => onDeleteSession(session.id)}
                >
                  <Trash2 aria-hidden="true" />
                  删除会话
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
});

function HighlightedSessionTitle({ title, query }: { title: string; query?: string }) {
  const needle = query?.trim();
  if (!needle) return title;

  const parts: React.ReactNode[] = [];
  const normalizedTitle = title.toLocaleLowerCase();
  const normalizedNeedle = needle.toLocaleLowerCase();
  let cursor = 0;
  let matchIndex = normalizedTitle.indexOf(normalizedNeedle);

  while (matchIndex >= 0) {
    if (matchIndex > cursor) parts.push(title.slice(cursor, matchIndex));
    const end = matchIndex + needle.length;
    parts.push(
      <mark
        key={`${matchIndex}-${end}`}
        className="rounded-xs bg-primary/15 px-0.5 text-foreground"
      >
        {title.slice(matchIndex, end)}
      </mark>,
    );
    cursor = end;
    matchIndex = normalizedTitle.indexOf(normalizedNeedle, cursor);
  }

  if (cursor === 0) return title;
  if (cursor < title.length) parts.push(title.slice(cursor));
  return parts;
}
