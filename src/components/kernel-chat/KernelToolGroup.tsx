import { memo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Brain, Check, ChevronRight, Loader2, Wrench, X } from "lucide-react";
import type { KernelMediaAttachment } from "../../types/kernel";
import type { ToolBlock } from "../../kernel/chat-types";
import { cn } from "../../lib/cn";

function formatDuration(ms: number | null): string {
  if (ms == null || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function parseServerPrefix(toolName: string): { server: string | null; shortName: string } {
  if (toolName.startsWith("mcp__")) {
    const parts = toolName.split("__");
    if (parts.length >= 3) {
      return { server: parts[1], shortName: parts.slice(2).join("__") };
    }
  }
  return { server: null, shortName: toolName || "工具调用" };
}

function AttachmentImage({
  threadId,
  attachment,
}: {
  threadId: string;
  attachment: KernelMediaAttachment;
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    if (dataUrl || loading) return;
    setLoading(true);
    setError(null);
    void invoke<string>("kernel_read_attachment", {
      threadId,
      attachmentId: attachment.id,
    })
      .then((url) => setDataUrl(url))
      .catch((err) => setError(String(err)))
      .finally(() => setLoading(false));
  };

  if (dataUrl) {
    return (
      <img
        src={dataUrl}
        alt={attachment.description || attachment.name || "工具附件图片"}
        className="max-h-64 rounded-md border border-border object-contain"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={load}
      disabled={loading}
      className="rounded-md border border-border bg-background/60 px-2.5 py-1.5 text-xs text-foreground hover:border-primary/40"
    >
      {loading
        ? "加载附件…"
        : error
          ? `加载失败：${error}`
          : `查看图片附件：${attachment.name || attachment.id}`}
    </button>
  );
}

/**
 * 回合内折叠的「思考摘要」披露块（基于原生 `<details>`/`<summary>`，
 * 支持无 JS 键盘操作与页面内查找展开）。
 */
export const KernelReasoningGroup = memo(function KernelReasoningGroup({
  summaries,
  indented = true,
}: {
  summaries: string[];
  indented?: boolean;
}) {
  if (summaries.length === 0) return null;
  return (
    <div className={indented ? "pl-[60px]" : undefined}>
      <details className="group rounded-lg border border-border/60 bg-muted/30">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ChevronRight
            aria-hidden
            className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
          <Brain aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span>思考摘要</span>
          <span className="ml-1 font-normal tabular-nums opacity-75">({summaries.length})</span>
        </summary>
        <div className="space-y-1.5 border-t border-border/50 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          {summaries.map((line, idx) => (
            <p key={idx} className="m-0 whitespace-pre-wrap break-words">
              {line}
            </p>
          ))}
        </div>
      </details>
    </div>
  );
});

/**
 * 回合内折叠的「工具活动」披露组：默认展示汇总行（数量、进行中/失败计数），
 * 展开后逐项查看工具入参、输出、耗时、MCP 服务来源及附件图片。
 */
export const KernelToolGroup = memo(function KernelToolGroup({
  threadId,
  items,
  indented = true,
}: {
  threadId: string;
  items: ToolBlock[];
  indented?: boolean;
}) {
  if (items.length === 0) return null;
  const runningCount = items.filter((t) => t.status === "running").length;
  const errorCount = items.filter((t) => t.status === "error").length;

  return (
    <div className={indented ? "pl-[60px]" : undefined}>
      <details className="group rounded-lg border border-border/60 bg-muted/20">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ChevronRight
            aria-hidden
            className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
          <Wrench aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span>工具活动</span>
          <span className="tabular-nums opacity-75">{items.length}</span>
          {runningCount > 0 && (
            <span className="ml-1 inline-flex items-center gap-1 text-primary">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              {runningCount} 进行中
            </span>
          )}
          {errorCount > 0 && <span className="ml-1 text-destructive">{errorCount} 失败</span>}
          {runningCount === 0 && errorCount === 0 && (
            <span className="ml-1 font-normal opacity-75">已完成</span>
          )}
        </summary>
        <div className="divide-y divide-border/40 border-t border-border/50">
          {items.map((tool) => {
            const { server, shortName } = parseServerPrefix(tool.name);
            const StatusIcon =
              tool.status === "running" ? Loader2 : tool.status === "error" ? X : Check;
            return (
              <details key={tool.id} className="group/item">
                <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-xs hover:bg-muted/40">
                  <StatusIcon
                    aria-hidden
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      tool.status === "error"
                        ? "text-destructive"
                        : tool.status === "running"
                          ? "animate-spin text-primary"
                          : "text-muted-foreground",
                    )}
                  />
                  {server && (
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {server}
                    </span>
                  )}
                  <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground">
                    {shortName}
                  </code>
                  {tool.decision && (
                    <span className="text-[10px] text-muted-foreground">{tool.decision}</span>
                  )}
                  <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                    {tool.status === "running"
                      ? "执行中"
                      : formatDuration(tool.durationMs) ||
                        (tool.status === "error" ? "失败" : "完成")}
                  </span>
                  <ChevronRight
                    aria-hidden
                    className="h-3 w-3 shrink-0 text-muted-foreground transition-transform group-open/item:rotate-90"
                  />
                </summary>
                <div className="space-y-2 border-t border-border/40 bg-background/40 px-4 py-2.5 text-[11px]">
                  {tool.arguments && (
                    <div>
                      <div className="mb-1 font-medium text-muted-foreground">参数</div>
                      <pre className="chat-scroll m-0 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-border/50 bg-muted/30 p-2 font-mono">
                        {tool.arguments}
                      </pre>
                    </div>
                  )}
                  {tool.output != null && tool.output !== "" && (
                    <div>
                      <div className="mb-1 font-medium text-muted-foreground">输出</div>
                      <pre
                        className={cn(
                          "chat-scroll m-0 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border border-border/50 p-2 font-mono",
                          tool.status === "error"
                            ? "border-destructive/40 bg-destructive/5 text-destructive"
                            : "bg-muted/30",
                        )}
                      >
                        {tool.output}
                      </pre>
                    </div>
                  )}
                  {tool.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {tool.attachments.map((att) => (
                        <AttachmentImage key={att.id} threadId={threadId} attachment={att} />
                      ))}
                    </div>
                  )}
                </div>
              </details>
            );
          })}
        </div>
      </details>
    </div>
  );
});
