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
  const failed = ["failed", "failure", "error"].includes(block.status) || Boolean(block.error);
  const status =
    (
      {
        running: "执行中",
        completed: "已完成",
        success: "已完成",
        failed: "失败",
        failure: "失败",
        error: "失败",
        cancelled: "已取消",
        interrupted: "已中断",
      } as Record<string, string>
    )[block.status] ?? block.status;

  return (
    <div>
      <details
        className={cn(
          "group rounded-lg border bg-muted/20",
          failed ? "border-destructive/40" : "border-border/60",
        )}
      >
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-xs">
          <ChevronRight
            aria-hidden
            className="h-3.5 w-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
          {isRunning ? (
            <Loader2
              className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin text-primary motion-reduce:animate-none"
              aria-hidden
            />
          ) : (
            <Bot className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="shrink-0 font-medium text-foreground">子智能体</span>
          {block.taskId && (
            <code className="min-w-0 max-w-full break-all rounded-xs bg-muted px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
              {block.taskId}
            </code>
          )}
          <span className="ms-auto flex flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5 tabular-nums text-2xs text-muted-foreground">
            {block.modelCalls != null && (
              <span className="whitespace-nowrap">{block.modelCalls} 轮采样</span>
            )}
            {block.modelRequestAttempts != null && (
              <span className="whitespace-nowrap">{block.modelRequestAttempts} 次请求</span>
            )}
            {block.totalTokens != null && (
              <span className="whitespace-nowrap">
                {block.usageIncomplete && "至少 "}
                {block.totalTokens.toLocaleString()} tok
              </span>
            )}
            {block.durationMs != null && (
              <span className="whitespace-nowrap">{(block.durationMs / 1000).toFixed(1)}s</span>
            )}
            <span className={failed ? "text-destructive" : undefined}>{status}</span>
          </span>
        </summary>
        <div className="space-y-2 border-t border-border/50 px-3 py-2.5 text-xs">
          {block.prompt && (
            <p className="m-0 whitespace-pre-wrap break-words text-muted-foreground">
              {block.prompt}
            </p>
          )}
          {block.mcpTools.length > 0 && (
            <p className="break-all text-xs text-muted-foreground">
              MCP 工具 · {block.mcpTools.join("、")}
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
