import { memo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "../ui/button";
import { MarkdownImage } from "../markdown/MarkdownImage";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  ChevronRight,
  Loader2,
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
  if (!items.length) return null;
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
  const image = useMutation({
    mutationFn: () =>
      invoke<string>("kernel_read_attachment", { threadId, attachmentId: attachment.id }),
  });
  const alt = attachment.description || attachment.name || "工具附件图片";
  if (image.data) return <MarkdownImage src={image.data} alt={alt} variant="thumb" />;
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-auto min-h-control-sm max-w-full whitespace-normal break-all"
      disabled={image.isPending}
      onClick={() => image.mutate()}
    >
      {image.isPending
        ? "加载附件…"
        : image.error
          ? "重试加载：" + String(image.error)
          : "查看图片：" + alt}
    </Button>
  );
}

export function KernelToolGroup({ threadId, items }: { threadId: string; items: ToolBlock[] }) {
  if (!items.length) return null;
  return (
    <div className="divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-subtle bg-card">
      {items.map((tool) => (
        <ToolRow key={tool.id} tool={tool} threadId={threadId} />
      ))}
    </div>
  );
}

const ToolRow = memo(function ToolRow({ tool, threadId }: { tool: ToolBlock; threadId: string }) {
  const [open, setOpen] = useState(false);
  const { server, shortName } = parseServerPrefix(tool.name);
  const { icon: StatusIcon, color, label } = TOOL_STATE[tool.status];
  const duration = formatDuration(tool.durationMs);
  return (
    <details className="group/item" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-control-lg cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-xs motion-safe:transition-colors hover:bg-muted pointer-coarse:min-h-control-touch [&::-webkit-details-marker]:hidden">
        <StatusIcon
          aria-hidden
          className={cn(
            "size-icon-sm shrink-0",
            color,
            tool.status === "running" && "motion-safe:animate-spin",
          )}
        />
        <span className="min-w-0 grow basis-28 break-all">
          {server && (
            <span className="me-1.5 text-xs text-muted-foreground">
              {server === "jk-tools" ? "内置" : server}
            </span>
          )}
          <code className="font-mono text-xs">{shortName}</code>
        </span>
        <span className="ms-auto flex max-w-full flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {tool.decision && <span className="break-all">{tool.decision}</span>}
          {duration && <span className="tabular-nums">{duration}</span>}
          <span className={color}>{label}</span>
          <ChevronRight aria-hidden className="size-icon-xs group-open/item:rotate-90" />
        </span>
      </summary>
      {open && (
        <div className="space-y-2 border-t border-border-subtle bg-muted/30 px-3 py-2.5 text-xs">
          {!tool.arguments && !tool.output && !tool.attachments.length && (
            <p className="text-muted-foreground">
              {tool.status === "running" ? "正在等待工具返回…" : "本次调用未记录参数或输出。"}
            </p>
          )}
          {[
            ["参数", tool.arguments],
            ["输出", tool.output],
          ].map(
            ([title, value]) =>
              value && (
                <div key={title}>
                  <div className="mb-1 font-medium text-muted-foreground">{title}</div>
                  <pre
                    className={cn(
                      "chat-scroll max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border-subtle bg-card p-2 font-mono leading-5",
                      title === "输出" &&
                        tool.status === "error" &&
                        "border-destructive/30 text-destructive",
                    )}
                  >
                    {value}
                  </pre>
                </div>
              ),
          )}
          {tool.attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {tool.attachments.map((attachment) => (
                <AttachmentImage key={attachment.id} threadId={threadId} attachment={attachment} />
              ))}
            </div>
          )}
        </div>
      )}
    </details>
  );
});
