import { Search } from "lucide-react";
import { isMacPlatform } from "../../lib/keyboard-bindings";
import { useUIStore } from "../../stores/ui-store";
import { Button } from "../ui/button";
import type { HomeSpace } from "./navigation";

const titles = { chat: "聊天", projects: "本地项目", architecture: "架构设计" };

export function WindowToolbar({
  space,
  project,
}: {
  space: HomeSpace;
  project?: { id: string; name: string };
}) {
  const showCommands = useUIStore((s) => s.showCommands);
  const scope = project?.id ?? (space === "chat" ? "chat" : null);
  const shortcut = isMacPlatform() ? "⌘K" : "Ctrl+K";
  return (
    <header className="relative z-40 flex h-window-toolbar shrink-0 select-none items-center gap-2 border-b border-border-subtle bg-sidebar backdrop-blur-glass backdrop-saturate-150 pl-20 pr-3">
      <div data-tauri-drag-region className="absolute inset-0" aria-hidden="true" />
      <div className="pointer-events-none relative flex min-w-0 grow items-center gap-2 text-xs">
        <span className="shrink-0 font-semibold tracking-tight">JKCodingAgent</span>
        <span className="truncate border-l border-border pl-2 text-foreground-secondary">
          {project?.name ?? titles[space]}
        </span>
      </div>
      {scope && (
        <Button
          variant="ghost"
          size="sm"
          className="relative px-2"
          aria-label="命令面板"
          title={`搜索会话或操作 (${shortcut})`}
          onClick={() => showCommands(scope)}
        >
          <Search aria-hidden />
          命令
          <kbd className="hidden rounded-xs border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-2xs text-muted-foreground sm:inline">
            {shortcut}
          </kbd>
        </Button>
      )}
    </header>
  );
}
