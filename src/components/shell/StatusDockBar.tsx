import { MonitorDot, Terminal } from "lucide-react";
import { cn } from "../../lib/cn";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

interface StatusDockBarProps {
  terminalActive: boolean;
  onToggleTerminal: () => void;
  browserActive: boolean;
  onToggleBrowser: () => void;
  statusText?: string;
}

export function StatusDockBar({
  terminalActive,
  onToggleTerminal,
  browserActive,
  onToggleBrowser,
  statusText,
}: StatusDockBarProps) {
  return (
    <footer className="flex h-control-md pointer-coarse:h-12 shrink-0 items-center justify-between gap-2 border-t border-border-subtle bg-sidebar px-2.5 text-2xs text-muted-foreground">
      <span className="min-w-0 flex-1 truncate px-1" title={statusText}>
        {statusText}
      </span>
      <div className="flex shrink-0 items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={cn(
                "inline-flex h-control-sm pointer-coarse:min-h-control-touch items-center gap-1.5 rounded-md px-2 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                terminalActive
                  ? "bg-primary-soft font-medium text-primary"
                  : "text-foreground-secondary hover:bg-muted hover:text-foreground",
              )}
              onClick={onToggleTerminal}
              aria-pressed={terminalActive}
            >
              <Terminal className="size-icon-sm" strokeWidth={1.8} aria-hidden="true" />
              终端
            </button>
          </TooltipTrigger>
          <TooltipContent side="top">显示 / 隐藏终端（⌘J）</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={cn(
                "inline-flex h-control-sm pointer-coarse:min-h-control-touch items-center gap-1.5 rounded-md px-2 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                browserActive
                  ? "bg-primary-soft font-medium text-primary"
                  : "text-foreground-secondary hover:bg-muted hover:text-foreground",
              )}
              onClick={onToggleBrowser}
              aria-pressed={browserActive}
            >
              <MonitorDot className="size-icon-sm" strokeWidth={1.8} aria-hidden="true" />
              浏览器
            </button>
          </TooltipTrigger>
          <TooltipContent side="top">打开 / 关闭浏览器标签</TooltipContent>
        </Tooltip>
      </div>
    </footer>
  );
}
