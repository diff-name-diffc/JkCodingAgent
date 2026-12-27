import * as React from "react";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import type { ChatCategory, ChatSession } from "../../../types";
import { useChatSessionsQuery } from "../../../hooks/use-chat-queries";
import { useKernelThreadStore } from "../../../kernel/thread-store";
import { useChatFilesStore } from "../../../stores/chat-files-store";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip";
import { ChatCategoryContextMenu } from "../../ChatCategoryContextMenu";
import { resolveCategoryIcon } from "./sidebar-state";
import { SidebarConversationItem } from "./SidebarConversationItem";

export interface SidebarCategoryGroupProps {
  category: ChatCategory | null;
  label: string;
  color: string;
  icon: string;
  total: number;
  initialSessions: ChatSession[];
  expanded: boolean;
  activeSessionId: string | null;
  onToggle: () => void;
  onSelectSession: (id: string) => void;
  categories: ChatCategory[];
  onNewSession?: () => void;
  onRenameCategory?: (category: ChatCategory) => void;
  onDeleteCategory?: (categoryId: string) => void;
  onMoveSessionToCategory?: (sessionId: string, categoryId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
}

export function SidebarCategoryGroup({
  category,
  label,
  color,
  icon,
  total,
  initialSessions,
  expanded,
  activeSessionId,
  onToggle,
  onSelectSession,
  categories,
  onNewSession,
  onRenameCategory,
  onDeleteCategory,
  onMoveSessionToCategory,
  onDeleteSession,
}: SidebarCategoryGroupProps) {
  const categorySessionsQuery = useChatSessionsQuery(
    category?.id ?? "",
    expanded && Boolean(category),
  );
  const sessions = React.useMemo(() => {
    const uniqueSessions = new Map<string, ChatSession>();
    for (const session of initialSessions) uniqueSessions.set(session.id, session);
    for (const session of categorySessionsQuery.data ?? []) uniqueSessions.set(session.id, session);
    return [...uniqueSessions.values()];
  }, [categorySessionsQuery.data, initialSessions]);
  const displayedTotal = Math.max(total, sessions.length);
  const kernelThreads = useKernelThreadStore((s) => s.threads);
  const runningSessionIds = React.useMemo(() => {
    const running = new Set<string>();
    for (const session of sessions) {
      if (kernelThreads[session.id]?.running) running.add(session.id);
    }
    return running;
  }, [kernelThreads, sessions]);

  const Icon = resolveCategoryIcon(icon);
  const openChatFiles = useChatFilesStore((state) => state.open);
  const filesTarget = useChatFilesStore((state) => state.target);

  const header = (
    <div className="flex w-full items-center gap-1 rounded-lg px-1.5 py-0.5">
      <button
        type="button"
        className="flex min-h-control-md pointer-coarse:min-h-control-touch min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 text-left text-xs font-medium text-foreground-secondary transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        onClick={onToggle}
        aria-expanded={expanded}
        title={label}
      >
        {expanded ? (
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        )}
        <Icon className="size-3.5 shrink-0" style={{ color }} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </button>
      <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">{displayedTotal}</span>
      {onNewSession && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={`在「${label}」中新建会话`}
              className="flex size-control-sm pointer-coarse:size-control-touch shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              onClick={(event) => {
                event.stopPropagation();
                onNewSession();
              }}
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">新建会话</TooltipContent>
        </Tooltip>
      )}
    </div>
  );

  return (
    <section>
      {category && (onRenameCategory || onDeleteCategory) ? (
        <ChatCategoryContextMenu
          category={category}
          onRename={() => onRenameCategory?.(category)}
          onDelete={() => onDeleteCategory?.(category.id)}
        >
          {header}
        </ChatCategoryContextMenu>
      ) : (
        header
      )}

      {expanded && (
        <ul className="ml-4 mt-0.5 space-y-0.5 border-l border-border-subtle pl-1.5" role="list">
          {categorySessionsQuery.isLoading && sessions.length === 0 ? (
            <li className="px-2.5 py-2 text-xs text-muted-foreground">正在加载会话…</li>
          ) : categorySessionsQuery.isError && sessions.length === 0 ? (
            <li className="px-2.5 py-2 text-xs text-destructive" role="alert">
              <button
                type="button"
                className="inline-flex min-h-6 items-center rounded-xs hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => void categorySessionsQuery.refetch()}
              >
                加载失败，点击重试
              </button>
            </li>
          ) : sessions.length === 0 ? (
            <li className="px-2.5 py-2 text-xs text-muted-foreground">暂无会话</li>
          ) : (
            sessions.map((session) => (
              <SidebarConversationItem
                key={session.id}
                session={session}
                isRunning={runningSessionIds.has(session.id)}
                active={session.id === activeSessionId}
                onSelect={() => onSelectSession(session.id)}
                categories={categories}
                onMoveSessionToCategory={onMoveSessionToCategory}
                onDeleteSession={onDeleteSession}
                filesActive={filesTarget?.sessionId === session.id}
                onOpenFiles={
                  category
                    ? () => {
                        if (session.id !== activeSessionId) onSelectSession(session.id);
                        openChatFiles(category.id, session.id);
                      }
                    : undefined
                }
              />
            ))
          )}
        </ul>
      )}
    </section>
  );
}
