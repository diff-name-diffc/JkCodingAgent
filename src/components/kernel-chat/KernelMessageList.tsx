import { memo, useMemo } from "react";
import { AlertCircle, Info, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import type { PythonCodeRunRecord } from "../../types";
import { createKernelChatState, type KernelBlock, type UserBlock } from "../../kernel/chat-types";
import { groupKernelRenderEntries } from "../../kernel/chat-load";
import {
  RECOVERABLE_STREAM_CODES,
  continueKernelTurn,
  useKernelThreadStore,
} from "../../kernel/thread-store";
import { useAutoScroll } from "../../hooks/use-auto-scroll";
import { cn } from "../../lib/cn";
import { ChatAvatar } from "../chat/chat-avatar";
import { EmptyChatState } from "../chat/empty-chat-state";
import type { ChatEmptyStateContent } from "../chat/chat-empty-content";
import { MarkdownImage } from "../markdown/MarkdownImage";
import { Button } from "../ui/button";
import { KernelDraftMessage } from "./KernelDraftMessage";
import { KernelProcessGroup } from "./KernelProcessGroup";
import { KernelUserInputCard } from "./KernelUserInputCard";
import { KernelSubagentCard } from "./KernelSubagentCard";

const KernelUserBubble = memo(function KernelUserBubble({ block }: { block: UserBlock }) {
  const isSteer = block.originKind === "steer";
  return (
    <div className="flex items-start justify-end gap-3">
      <div className="flex max-w-[72%] flex-col items-end gap-1">
        {isSteer && (
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            运行时纠偏
          </span>
        )}
        <div
          className={cn(
            "ai-user-bubble rounded-[18px] rounded-br-[4px] px-4 py-3 text-[15px] leading-7",
            block.optimistic && "opacity-80",
          )}
        >
          {block.text && <p className="m-0 whitespace-pre-wrap break-words">{block.text}</p>}
          {block.images.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {block.images.map((src, idx) => (
                <MarkdownImage
                  key={`${block.id}-img-${idx}`}
                  src={src}
                  alt="附件图片"
                  variant="thumb"
                />
              ))}
            </div>
          )}
        </div>
      </div>
      <ChatAvatar role="user" className="mt-0.5" />
    </div>
  );
});

export interface KernelMessageListProps {
  threadId: string | null;
  emptyState?: ChatEmptyStateContent;
  onPickPrompt?: (prompt: string) => void;
  pythonRunRecords?: Record<string, PythonCodeRunRecord>;
  onRunPython?: (target: {
    messageId: string;
    codeBlockIndex: number;
    code: string;
    codeHash: string;
  }) => void;
  modelLibraryId?: string;
  className?: string;
}

/**
 * 内核消息流列表（按模型步渲染协议）：
 * - 每步按 `think → 工具活动 → 草稿正文` 渲染，think 与工具活动默认折叠；
 * - 最终结论出现时折叠全部过程块，并单独渲染最终结论正文（流式纯文本，定稿 Markdown）；
 * - 待处理的 `userInput` 审批/澄清卡片置底浮动；
 * - 对可恢复 gRPC 错误（RESOURCE_EXHAUSTED / DEADLINE_EXCEEDED / UNAVAILABLE）提供「继续上轮」。
 */
export function KernelMessageList({
  threadId,
  emptyState,
  onPickPrompt,
  pythonRunRecords,
  onRunPython,
  modelLibraryId,
  className,
}: KernelMessageListProps) {
  const threadState = useKernelThreadStore((s) => (threadId ? s.threads[threadId] : undefined));
  const state = useMemo(
    () => threadState ?? createKernelChatState(threadId ?? ""),
    [threadState, threadId],
  );
  const entries = useMemo(
    () => groupKernelRenderEntries(state.blocks, state.running),
    [state.blocks, state.running],
  );
  const { containerRef } = useAutoScroll(threadId);

  const renderNonGroupBlock = (block: KernelBlock, nested = false) => {
    switch (block.type) {
      case "user":
        return <KernelUserBubble key={block.id} block={block} />;
      case "agent":
        return (
          <KernelDraftMessage
            key={block.id}
            block={block}
            showAvatar={!nested}
            pythonRunRecords={pythonRunRecords}
            onRunPython={state.running ? undefined : onRunPython}
          />
        );
      case "subagent":
        return <KernelSubagentCard key={block.id} block={block} />;
      case "userInput":
        return <KernelUserInputCard key={block.id} threadId={threadId ?? ""} block={block} />;
      case "compaction":
        return (
          <div key={block.id} className={nested ? undefined : "pl-[60px]"}>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/30 px-2.5 py-1 text-[11px] text-muted-foreground">
              <RefreshCw
                className={cn("h-3 w-3", block.status === "running" && "animate-spin")}
                aria-hidden
              />
              <span>
                {block.status === "running"
                  ? "正在压缩上下文…"
                  : block.status === "failed"
                    ? `上下文压缩失败：${block.message ?? ""}`
                    : "已压缩上下文"}
              </span>
            </div>
          </div>
        );
      case "notice":
        return (
          <div key={block.id} className={nested ? undefined : "pl-[60px]"}>
            <div
              className={cn(
                "flex items-start gap-2 rounded-md border px-3 py-2 text-xs",
                block.level === "error"
                  ? "border-destructive/40 bg-destructive/5 text-destructive"
                  : block.level === "warning"
                    ? "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300"
                    : "border-border/60 bg-muted/20 text-muted-foreground",
              )}
            >
              {block.level === "info" ? (
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              ) : (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              )}
              <span className="whitespace-pre-wrap break-words">{block.message}</span>
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  const isEmpty = entries.length === 0 && !state.error && !state.running;
  if (isEmpty) {
    return (
      <EmptyChatState
        onPickPrompt={(p) => onPickPrompt?.(p)}
        title={emptyState?.title}
        copy={emptyState?.copy}
        prompts={emptyState?.prompts}
        className={className}
      />
    );
  }

  const canContinue =
    !state.running &&
    Boolean(state.streamErrorCode && RECOVERABLE_STREAM_CODES.has(state.streamErrorCode));

  return (
    <div className={cn("relative min-h-0 flex-1", className)}>
      <div
        ref={containerRef}
        className="chat-scroll h-full overflow-y-auto overflow-x-hidden"
        role="log"
        tabIndex={0}
        aria-label="会话消息"
        aria-live="polite"
        aria-busy={state.running}
      >
        <div className="chat-prose flex flex-col gap-5 py-6">
          {entries.map((entry) => {
            if (entry.kind === "process") {
              return (
                <KernelProcessGroup
                  key={entry.key}
                  entry={entry}
                  threadId={threadId ?? ""}
                  renderExtra={(block) => renderNonGroupBlock(block, true)}
                  pythonRunRecords={pythonRunRecords}
                  onRunPython={state.running ? undefined : onRunPython}
                />
              );
            }
            if (entry.kind === "conclusion") {
              return (
                <KernelDraftMessage
                  key={entry.key}
                  block={entry.block}
                  pythonRunRecords={pythonRunRecords}
                  onRunPython={state.running ? undefined : onRunPython}
                />
              );
            }
            return renderNonGroupBlock(entry.block);
          })}

          {state.running && !state.blocks.some((b) => b.type === "agent" && b.streaming) && (
            <div
              className="flex items-center gap-2 pl-[60px] text-xs text-muted-foreground"
              role="status"
            >
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
              <span>思考与执行中…</span>
            </div>
          )}

          {state.error && threadId && (
            <div
              className="ml-[60px] flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
              role="alert"
            >
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{state.error}</span>
              {canContinue && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void continueKernelTurn(threadId, modelLibraryId)}
                >
                  <RotateCcw className="mr-1 h-3.5 w-3.5" aria-hidden />
                  继续上轮
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
