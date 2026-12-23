import * as React from "react";
import { MessageSquarePlus, PanelLeft, Search, Settings, TerminalSquare } from "lucide-react";
import type { ChatSession } from "../../types";
import { cn } from "../../lib/cn";
import { isImeComposing } from "../../lib/keyboard-bindings";
import { moveListFocus } from "../../lib/list-focus";
import { useUIStore } from "../../stores/ui-store";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

const LIST_NAV_KEYS = new Set(["ArrowUp", "ArrowDown", "Home", "End"]);

export interface CommandPaletteProps {
  open: boolean;
  sessions: ChatSession[];
  onOpenChange: (open: boolean) => void;
  onNewConversation: () => void;
  onSelectSession: (id: string) => void;
  onFocusPrompt: () => void;
  onToggleSidebar: () => void;
}

export function CommandPalette({
  open,
  sessions,
  onOpenChange,
  onNewConversation,
  onSelectSession,
  onFocusPrompt,
  onToggleSidebar,
}: CommandPaletteProps) {
  const [query, setQuery] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const close = React.useCallback(() => onOpenChange(false), [onOpenChange]);

  const handleInputKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (moveListFocus(listRef.current, event.key, { selector: "button" })) {
        event.preventDefault();
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (isImeComposing(event)) return;
      listRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.click();
    }
  }, []);

  const handleListKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || !LIST_NAV_KEYS.has(event.key)) return;
    if (moveListFocus(listRef.current, event.key, { selector: "button", wrap: false })) {
      event.preventDefault();
    }
  }, []);

  React.useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredSessions = normalizedQuery
    ? sessions.filter((session) => session.title.toLowerCase().includes(normalizedQuery))
    : sessions.slice(0, 8);

  const run = (action: () => void) => {
    onOpenChange(false);
    action();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        className="top-[13dvh] w-[min(600px,calc(100vw-2rem))] translate-y-0 gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <DialogTitle className="sr-only">命令面板</DialogTitle>
        <DialogDescription className="sr-only">搜索会话或执行常用操作</DialogDescription>
        <div className="flex items-center gap-2.5 border-b border-border-subtle px-4 py-2.5">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input
            ref={inputRef}
            aria-label="搜索命令或会话"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="搜索会话或输入动作…"
            className="h-8 border-0 bg-transparent px-0 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          />
          <kbd className="shrink-0 rounded border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            Esc
          </kbd>
        </div>

        <div
          className="chat-scroll max-h-[min(60dvh,460px)] overflow-y-auto p-2"
          ref={listRef}
          onKeyDown={handleListKeyDown}
        >
          <CommandSection title="快捷动作">
            <CommandButton
              icon={<MessageSquarePlus />}
              label="新建对话"
              shortcut="⌘N"
              onClick={() => run(onNewConversation)}
            />
            <CommandButton
              icon={<TerminalSquare />}
              label="聚焦输入框"
              shortcut="⌘L"
              onClick={() => run(onFocusPrompt)}
            />
            <CommandButton
              icon={<PanelLeft />}
              label="切换侧边栏"
              shortcut="⌘B"
              onClick={() => run(onToggleSidebar)}
            />
            <CommandButton
              icon={<Settings />}
              label="打开设置"
              onClick={() => run(() => useUIStore.getState().openAppSettings())}
            />
          </CommandSection>

          <CommandSection title={normalizedQuery ? "匹配的会话" : "最近会话"}>
            {filteredSessions.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                没有匹配的会话
              </div>
            ) : (
              filteredSessions.map((session) => (
                <CommandButton
                  key={session.id}
                  label={session.title.trim() || "新对话"}
                  meta={new Date(session.updatedAt).toLocaleString()}
                  onClick={() => run(() => onSelectSession(session.id))}
                />
              ))
            )}
          </CommandSection>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CommandSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-2 last:mb-0">
      <h3 className="px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">{title}</h3>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

function CommandButton({
  icon,
  label,
  meta,
  shortcut,
  onClick,
}: {
  icon?: React.ReactNode;
  label: string;
  meta?: string;
  shortcut?: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      className="h-auto w-full justify-start rounded-md px-2.5 py-2 text-left font-normal"
      onClick={onClick}
    >
      {icon && (
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-3.5">
          {icon}
        </span>
      )}
      <span className={cn("min-w-0 flex-1", !icon && "pl-1")}>
        <span className="block truncate text-xs font-medium text-foreground">{label}</span>
        {meta && (
          <span className="mt-0.5 block truncate text-[11px] font-normal text-muted-foreground">
            {meta}
          </span>
        )}
      </span>
      {shortcut && (
        <kbd className="shrink-0 rounded border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          {shortcut}
        </kbd>
      )}
    </Button>
  );
}
