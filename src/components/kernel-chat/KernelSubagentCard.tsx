import { memo } from "react";
import { Bot, ChevronRight, Loader2 } from "lucide-react";
import type { SubagentBlock } from "../../kernel/chat-types";
import { cn } from "../../lib/cn";

export const KernelSubagentCard = memo(function KernelSubagentCard({
  block,
}: {
  block: SubagentBlock;
}) {
  const isRunning = block.status === "running";
  const failed = block.status === "failed" || block.status === "error" || Boolean(block.error);

  return (
    <div className="pl-[60px]">
      <details
        className={cn(
          "group rounded-lg border bg-muted/20",
          failed ? "border-destructive/40" : "border-border/60",
        )}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs">
          <ChevronRight
            aria-hidden
            className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
          />
          {isRunning ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" aria-hidden />
          ) : (
            <Bot className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="font-medium text-foreground">子智能体</span>
          {block.taskId && (
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {block.taskId}
            </code>
          )}
          <span className="ml-auto flex items-center gap-2 tabular-nums text-[11px] text-muted-foreground">
            {block.modelCalls != null && <span>{block.modelCalls} 轮采样</span>}
            {block.modelRequestAttempts != null && <span>{block.modelRequestAttempts} 次请求</span>}
            {block.totalTokens != null && <span>{block.totalTokens.toLocaleString()} tok</span>}
            {block.durationMs != null && <span>{(block.durationMs / 1000).toFixed(1)}s</span>}
            <span className={failed ? "text-destructive" : undefined}>{block.status}</span>
          </span>
        </summary>
        <div className="space-y-2 border-t border-border/50 px-3 py-2.5 text-xs">
          {block.prompt && (
            <p className="m-0 whitespace-pre-wrap break-words text-muted-foreground">
              {block.prompt}
            </p>
          )}
          {block.error && (
            <p className="m-0 whitespace-pre-wrap break-words text-destructive">{block.error}</p>
          )}
        </div>
      </details>
    </div>
  );
});
