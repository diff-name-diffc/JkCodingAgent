import { AlertTriangle, Check, ChevronDown, Folder, FolderClock } from "lucide-react";
import type { ChatSession } from "../../types";
import { cn } from "../../lib/cn";
import { formatRelativeTime } from "../../utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Badge } from "../ui/badge";
import { pathBaseName, type ChatFileRoot } from "./chat-files-model";

export interface ChatFilesDirectoryNavProps {
  roots: ChatFileRoot[];
  selectedRoot: string | null;
  onSelectRoot: (path: string) => void;
  sessions: ChatSession[];
  selectedSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  sessionDirExists: boolean;
  loading: boolean;
}

const sessionLabel = (session: ChatSession | null) =>
  session ? session.title.trim() || "新对话" : "当前会话";

export function ChatFilesDirectoryNav({
  roots,
  selectedRoot,
  onSelectRoot,
  sessions,
  selectedSessionId,
  onSelectSession,
  sessionDirExists,
  loading,
}: ChatFilesDirectoryNavProps) {
  const projectRoots = roots.filter((root) => root.kind === "project");
  const sessionRoot = roots.find((root) => root.kind === "session") ?? null;
  const selectedSession = sessions.find((session) => session.id === selectedSessionId) ?? null;
  const sessionName = sessionLabel(selectedSession);
  const sessionActive = sessionRoot !== null && selectedRoot === sessionRoot.path;
  const hasContent = roots.length > 0 || sessions.length > 0;

  return (
    <nav
      className="chat-scroll flex max-h-[44%] shrink-0 flex-col gap-1 overflow-y-auto border-b border-border-subtle px-2 py-2"
      aria-label="浏览位置"
    >
      <div className="flex items-center justify-between gap-2 px-1.5 pb-0.5">
        <span className="text-[11px] font-medium text-muted-foreground">位置</span>
        {roots.length > 0 && (
          <Badge variant="neutral" className="px-1.5 py-0 text-[10px] tabular-nums">
            {roots.length}
          </Badge>
        )}
      </div>

      {loading ? (
        <p className="px-2 py-3 text-xs text-muted-foreground" role="status">
          正在读取目录…
        </p>
      ) : !hasContent ? (
        <p className="px-2 py-3 text-xs text-muted-foreground">暂无可用会话临时目录。</p>
      ) : (
        <ul className="space-y-0.5 p-0" role="list">
          {projectRoots.map((root) => {
            const invalid = root.error !== null;
            const active = !invalid && selectedRoot === root.path;
            return (
              <li
                key={root.key}
                className={cn(
                  "flex min-h-8 items-center rounded-lg transition-colors",
                  active
                    ? "bg-surface-selected text-foreground"
                    : "text-foreground-secondary hover:bg-muted hover:text-foreground",
                  invalid && "opacity-75",
                )}
              >
                <button
                  type="button"
                  className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                  aria-disabled={invalid || undefined}
                  aria-current={active ? "page" : undefined}
                  title={invalid ? `${root.path}\n${root.error}` : root.path}
                  onClick={() => {
                    if (!invalid) onSelectRoot(root.path);
                  }}
                >
                  {invalid ? (
                    <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
                  ) : (
                    <Folder className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  )}
                  <span className="min-w-0 flex-1 truncate">
                    {pathBaseName(root.path) || root.path}
                  </span>
                  {invalid ? (
                    <span className="shrink-0 text-[10px] font-medium text-warning">失效</span>
                  ) : null}
                </button>
              </li>
            );
          })}

          {(sessionRoot || sessions.length > 0) && projectRoots.length > 0 && (
            <li
              aria-hidden="true"
              role="presentation"
              className="mx-1 my-1 h-px bg-border-subtle"
            />
          )}

          {(sessionRoot || sessions.length > 0) && (
            <li
              className={cn(
                "group flex min-h-8 items-center rounded-lg transition-colors",
                sessionActive
                  ? "bg-surface-selected text-foreground"
                  : "text-foreground-secondary hover:bg-muted hover:text-foreground",
              )}
            >
              {sessionRoot ? (
                <button
                  type="button"
                  className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                  aria-current={sessionActive ? "page" : undefined}
                  title={`会话临时目录 · ${sessionRoot.path}`}
                  onClick={() => onSelectRoot(sessionRoot.path)}
                >
                  <FolderClock className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{sessionName}</span>
                  {!sessionDirExists && (
                    <span className="shrink-0 rounded bg-warning/10 px-1.5 py-0.5 text-[10px] text-warning">
                      未创建
                    </span>
                  )}
                </button>
              ) : (
                <span className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 px-2 text-xs text-muted-foreground">
                  <FolderClock className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{sessionName}</span>
                </span>
              )}

              {sessions.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-background"
                      title="切换会话临时目录"
                      aria-label="切换会话临时目录"
                    >
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-56">
                    <div className="chat-scroll max-h-72 overflow-y-auto">
                      {sessions.map((session) => {
                        const current = session.id === selectedSessionId;
                        return (
                          <DropdownMenuItem
                            key={session.id}
                            className={cn(current && "bg-primary-soft text-primary")}
                            aria-current={current ? "true" : undefined}
                            onSelect={() => onSelectSession(session.id)}
                          >
                            <span className="min-w-0 flex-1 truncate">{sessionLabel(session)}</span>
                            <span className="shrink-0 text-[10px] text-muted-foreground">
                              {formatRelativeTime(session.updatedAt)}
                            </span>
                            {current && (
                              <Check className="size-3 text-primary" aria-hidden="true" />
                            )}
                          </DropdownMenuItem>
                        );
                      })}
                    </div>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          )}
        </ul>
      )}
    </nav>
  );
}
