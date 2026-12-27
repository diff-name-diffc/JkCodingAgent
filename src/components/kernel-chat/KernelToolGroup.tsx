import { memo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Brain,
  Check,
  ChevronRight,
  Layers,
  Loader2,
  Wrench,
  X,
  CircleHelp,
  CircleSlash,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import type { KernelMediaAttachment } from "../../types/kernel";
import type { ToolBlock, ToolStatus } from "../../kernel/chat-types";
import { cn } from "../../lib/cn";

const TOOL_STATE = {
  running: { label: "执行中", icon: Loader2, color: "text-primary" },
  interactive: { label: "会话运行中", icon: Terminal, color: "text-primary" },
  error: { label: "失败", icon: X, color: "text-destructive" },
  success: { label: "完成", icon: Check, color: "text-success" },
  cancelled: { label: "已取消", icon: CircleSlash, color: "text-muted-foreground" },
  unknown: { label: "结果未知", icon: CircleHelp, color: "text-muted-foreground" },
} satisfies Record<ToolStatus, { label: string; icon: LucideIcon; color: string }>;

export function ToolSummary({ items }: { items: ToolBlock[] }) {
  const counts = new Map<ToolStatus, number>();
  for (const { status } of items) {
    if (status !== "success") counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return (
    <span className="ms-auto inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-2xs tabular-nums">
      {counts.size === 0 && "已完成"}
      {[...counts].map(([status, count]) => (
        <span className={TOOL_STATE[status].color} key={status}>
          {count} {TOOL_STATE[status].label}
        </span>
      ))}
    </span>
  );
}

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
        className="max-h-64 max-w-full rounded-md border border-border object-contain"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={load}
      disabled={loading}
      className="max-w-full break-all rounded-md border border-border bg-card px-2.5 py-1.5 text-xs text-foreground hover:border-primary/40"
    >
      {loading
        ? "加载附件…"
        : error
          ? `加载失败：${error}`
          : `查看图片附件：${attachment.name || attachment.id}`}
    </button>
  );
}

const DISCLOSURE_SUMMARY_CLASS =
  "flex cursor-pointer list-none flex-wrap items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground [&::-webkit-details-marker]:hidden";

export const ToolItemsList = memo(function ToolItemsList({
  threadId,
  items,
}: {
  threadId: string;
  items: ToolBlock[];
}) {
  return (
    <div className="divide-y divide-border/40 overflow-hidden rounded-md border border-border/40 bg-muted/25">
      {items.map((tool) => {
        const { server, shortName } = parseServerPrefix(tool.name);
        const { icon: StatusIcon, color, label } = TOOL_STATE[tool.status];
        const duration = formatDuration(tool.durationMs);
        return (
          <details key={tool.id} className="group/item">
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-xs transition-colors hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
              <span className="flex min-w-0 grow basis-44 items-center gap-2">
                <StatusIcon
                  aria-hidden
                  className={cn(
                    "size-icon-sm shrink-0",
                    color,
                    tool.status === "running" && "animate-spin motion-reduce:animate-none",
                  )}
                />
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                  {server && (
                    <span className="break-all rounded-xs bg-muted px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
                      {server === "jk-tools" ? "内置" : server}
                    </span>
                  )}
                  <code className="min-w-0 break-all font-mono text-xs text-foreground">
                    {shortName}
                  </code>
                </span>
              </span>
              <span className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-2 text-2xs text-muted-foreground">
                {tool.decision && <span className="break-all">{tool.decision}</span>}
                {duration && <span className="tabular-nums">{duration}</span>}
                <span className={color}>{label}</span>
                <ChevronRight
                  aria-hidden
                  className="size-3 shrink-0 transition-transform group-open/item:rotate-90 motion-reduce:transition-none"
                />
              </span>
            </summary>
            <div className="space-y-2 border-t border-border/40 bg-muted/20 px-3 py-2.5 text-2xs">
              {!tool.arguments && !tool.output && !tool.attachments.length && (
                <p className="text-xs text-muted-foreground">
                  {tool.status === "running" ? "正在等待工具返回…" : "本次调用未记录参数或输出。"}
                </p>
              )}
              {tool.arguments && (
                <div>
                  <div className="mb-1 font-medium text-muted-foreground">参数</div>
                  <pre className="chat-scroll m-0 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xs border border-border/40 bg-card p-2 font-mono">
                    {tool.arguments}
                  </pre>
                </div>
              )}
              {tool.output != null && tool.output !== "" && (
                <div>
                  <div className="mb-1 font-medium text-muted-foreground">输出</div>
                  <pre
                    className={cn(
                      "chat-scroll m-0 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xs border border-border/40 p-2 font-mono",
                      tool.status === "error"
                        ? "border-destructive/30 bg-destructive/5 text-destructive"
                        : "bg-card",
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
  );
});

/**
 * 回合内折叠的「思考摘要」披露块：无边框紧凑行，默认收起。
 */
export const KernelReasoningGroup = memo(function KernelReasoningGroup({
  summaries,
}: {
  summaries: string[];
}) {
  if (summaries.length === 0) return null;
  return (
    <details className="group">
      <summary className={DISCLOSURE_SUMMARY_CLASS}>
        <ChevronRight
          aria-hidden
          className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        <Brain aria-hidden className="h-3.5 w-3.5 shrink-0" />
        <span className="font-medium">思考摘要</span>
        <span className="tabular-nums text-muted-foreground/80">({summaries.length})</span>
      </summary>
      <div className="ml-5 space-y-1.5 border-l border-border/60 py-0.5 pl-3 text-xs leading-6 text-muted-foreground">
        {summaries.map((line, idx) => (
          <p key={idx} className="m-0 whitespace-pre-wrap break-words">
            {line}
          </p>
        ))}
      </div>
    </details>
  );
});

/**
 * 回合内折叠的「工具活动」披露组：默认只展示一行汇总，展开后逐项查看详情。
 */
export const KernelToolGroup = memo(function KernelToolGroup({
  threadId,
  items,
}: {
  threadId: string;
  items: ToolBlock[];
}) {
  if (items.length === 0) return null;

  return (
    <details className="group">
      <summary className={DISCLOSURE_SUMMARY_CLASS}>
        <ChevronRight
          aria-hidden
          className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        <Wrench aria-hidden className="h-3.5 w-3.5 shrink-0" />
        <span className="font-medium">工具活动</span>
        <span className="tabular-nums text-muted-foreground/80">{items.length}</span>
        <ToolSummary items={items} />
      </summary>
      <div className="mt-1.5 sm:ps-5">
        <ToolItemsList threadId={threadId} items={items} />
      </div>
    </details>
  );
});

/**
 * 连续无正文步骤合并后的折叠活动块：将一段「思考 + 工具」收敛为单行披露，
 * 展开后按思考摘要与工具明细查看，避免中间过程刷屏。
 */
export const KernelActivityGroup = memo(function KernelActivityGroup({
  threadId,
  reasoningCount,
  summaries,
  tools,
}: {
  threadId: string;
  reasoningCount: number;
  summaries: string[];
  tools: ToolBlock[];
}) {
  if (reasoningCount === 0 && summaries.length === 0 && tools.length === 0) return null;
  const hasTools = tools.length > 0;

  return (
    <details className="group/act">
      <summary className={DISCLOSURE_SUMMARY_CLASS}>
        <ChevronRight
          aria-hidden
          className="h-3.5 w-3.5 shrink-0 transition-transform group-open/act:rotate-90 motion-reduce:transition-none"
        />
        {hasTools ? (
          <Wrench aria-hidden className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <Brain aria-hidden className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className="font-medium">{hasTools ? "工具活动" : "思考过程"}</span>
        {hasTools && <span className="tabular-nums text-muted-foreground/80">{tools.length}</span>}
        {reasoningCount > 0 && (
          <span className="tabular-nums text-muted-foreground/80">· 思考 {reasoningCount}</span>
        )}
        {hasTools && <ToolSummary items={tools} />}
      </summary>
      <div className="mt-1.5 space-y-3 py-0.5 sm:ms-5 sm:border-s sm:border-border-subtle sm:ps-3">
        {summaries.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
              <Layers className="h-3 w-3" aria-hidden />
              <span>思考摘要</span>
            </div>
            <div className="space-y-1.5 text-xs leading-6 text-muted-foreground">
              {summaries.map((line, idx) => (
                <p key={idx} className="m-0 whitespace-pre-wrap break-words">
                  {line}
                </p>
              ))}
            </div>
          </div>
        )}
        {hasTools && <ToolItemsList threadId={threadId} items={tools} />}
      </div>
    </details>
  );
});
