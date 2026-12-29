import { memo, useCallback, useMemo, useRef } from "react";
import { elementScroll, useVirtualizer } from "@tanstack/react-virtual";
import { AlertCircle, ChevronUp, Info, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import type { PythonRunnerBinding } from "../../types";
import { createKernelChatState, type KernelBlock, type UserBlock } from "../../kernel/chat-types";
import {
  groupKernelAssistantTurns,
  projectKernelRenderEntries,
  type KernelListItem,
} from "../../kernel/step-projection";
import {
  RECOVERABLE_STREAM_CODES,
  continueKernelTurn,
  loadEarlierKernelHistory,
  useKernelThreadStore,
} from "../../kernel/thread-store";
import { useAutoScroll } from "../../hooks/use-auto-scroll";
import { cn } from "../../lib/cn";
import { ChatAvatar } from "../chat/chat-avatar";
import { EmptyChatState, type ChatEmptyStateContent } from "../chat/empty-chat-state";
import { MarkdownImage } from "../markdown/MarkdownImage";
import { Button } from "../ui/button";
import { KernelAssistantTurn } from "./KernelAssistantTurn";
import { KernelDraftMessage } from "./KernelDraftMessage";
import { KernelUserInputCard } from "./KernelUserInputCard";
import { KernelSubagentCard } from "./KernelSubagentCard";

const KernelUserBubble = memo(function KernelUserBubble({ block }: { block: UserBlock }) {
  const isSteer = block.originKind === "steer";
  return (
    <div className="flex items-start justify-end gap-3">
      <div className="flex max-w-3/4 flex-col items-end gap-1">
        {isSteer && (
          <span className="rounded-xs border border-primary-border bg-primary-soft px-1.5 py-0.5 text-2xs font-medium text-link">
            运行时纠偏
          </span>
        )}
        <div
          className={cn(
            "max-w-full rounded-xl rounded-br-md border border-primary-border bg-bubble px-4 py-2.5 text-md leading-7 text-bubble-foreground shadow-xs select-text",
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

interface KernelMessageListProps {
  threadId: string | null;
  emptyState?: ChatEmptyStateContent;
  onPickPrompt?: (prompt: string) => void;
  pythonRunner?: PythonRunnerBinding;
  modelLibraryId?: string;
  className?: string;
}

/**
 * 内核消息流列表（按模型步渲染协议）：
 * - 过程段内 think 与工具活动默认折叠，连续无正文步骤合并折叠为单行；
 * - 最终结论出现时折叠全部过程块，并单独渲染最终结论正文（流式与定稿均为 Markdown）；
 * - 待处理的 `userInput` 审批/澄清卡片置底浮动；
 * - 对可恢复 gRPC 错误（RESOURCE_EXHAUSTED / DEADLINE_EXCEEDED / UNAVAILABLE）提供「继续上轮」。
 */
export function KernelMessageList({
  threadId,
  emptyState,
  onPickPrompt,
  pythonRunner,
  modelLibraryId,
  className,
}: KernelMessageListProps) {
  const threadState = useKernelThreadStore((s) => (threadId ? s.threads[threadId] : undefined));
  const state = useMemo(
    () => threadState ?? createKernelChatState(threadId ?? ""),
    [threadState, threadId],
  );
  const effectivePythonRunner = useMemo<PythonRunnerBinding | undefined>(
    () =>
      pythonRunner
        ? {
            records: pythonRunner.records,
            onInspect: pythonRunner.onInspect,
            onRun: state.running ? undefined : pythonRunner.onRun,
          }
        : undefined,
    [pythonRunner, state.running],
  );
  const entries = useMemo(
    () => projectKernelRenderEntries(state.blocks, state.running),
    [state.blocks, state.running],
  );
  const { containerRef, adjustScrollPosition, stopFollowing } = useAutoScroll(threadId);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const attachScroll = useCallback(
    (element: HTMLDivElement | null) => {
      scrollRef.current = element;
      containerRef(element);
    },
    [containerRef],
  );
  // 待回复卡片始终挂载，滚动查看历史时不能丢失已经输入的内容。
  const { history, pending } = useMemo(() => {
    const index = entries.findIndex(
      (entry) =>
        entry.kind === "block" &&
        entry.block.type === "userInput" &&
        entry.block.status === "pending",
    );
    return index < 0
      ? { history: entries, pending: [] }
      : { history: entries.slice(0, index), pending: entries.slice(index) };
  }, [entries]);
  const historyItems = useMemo(() => groupKernelAssistantTurns(history), [history]);
  // 从第一页起就保持同一虚拟列表。向前插入时按原消息 key 锚定阅读位置。
  const virtual = state.hasPagedHistory || historyItems.length > 40;
  const getItemKey = useCallback(
    (index: number) => `${threadId}:${historyItems[index].key}`,
    [historyItems, threadId],
  );
  const rows = useVirtualizer({
    count: historyItems.length,
    enabled: virtual,
    getScrollElement: () => scrollRef.current,
    getItemKey,
    anchorTo: "end",
    estimateSize: () => 104,
    overscan: 6,
    scrollToFn: (offset, options, instance) =>
      adjustScrollPosition(() => elementScroll(offset, options, instance)),
  });

  const renderNonGroupBlock = (block: KernelBlock) => {
    switch (block.type) {
      case "user":
        return <KernelUserBubble key={block.id} block={block} />;
      case "agent":
        return (
          <KernelDraftMessage key={block.id} block={block} pythonRunner={effectivePythonRunner} />
        );
      case "subagent":
        return <KernelSubagentCard key={block.id} block={block} />;
      case "userInput":
        return <KernelUserInputCard key={block.id} threadId={threadId ?? ""} block={block} />;
      case "compaction":
        return (
          <div key={block.id}>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-card backdrop-blur-glass px-2.5 py-1 text-2xs text-muted-foreground shadow-xs">
              <RefreshCw
                className={cn("h-3 w-3", block.status === "running" && "motion-safe:animate-spin")}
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
          <div key={block.id}>
            <div
              className={cn(
                "flex items-start gap-2 rounded-md border px-3 py-2 text-xs",
                block.level === "error"
                  ? "border-destructive/40 bg-destructive/5 text-destructive"
                  : block.level === "warning"
                    ? "border-warning/40 bg-warning/5 text-warning"
                    : "border-border/60 bg-muted/20 text-muted-foreground",
              )}
            >
              {block.level === "info" ? (
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              ) : (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              )}
              <span className="min-w-0 whitespace-pre-wrap break-words">{block.message}</span>
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  const renderListItem = (item: KernelListItem) => {
    if (item.kind === "assistant") {
      return (
        <KernelAssistantTurn
          key={item.key}
          process={item.process}
          conclusion={item.conclusion}
          threadId={threadId ?? ""}
          renderExtra={renderNonGroupBlock}
          pythonRunner={effectivePythonRunner}
        />
      );
    }
    return renderNonGroupBlock(item.block);
  };

  const isEmpty = !state.nextPageToken && entries.length === 0 && !state.error && !state.running;
  if (isEmpty) {
    return (
      <EmptyChatState
        onPickPrompt={(p) => onPickPrompt?.(p)}
        title={emptyState?.title}
        copy={emptyState?.copy}
        prompts={emptyState?.prompts}
      />
    );
  }

  const canContinue =
    !state.running &&
    Boolean(state.streamErrorCode && RECOVERABLE_STREAM_CODES.has(state.streamErrorCode));

  return (
    <div className={cn("relative min-h-0 flex-1", className)}>
      <div
        ref={attachScroll}
        className="chat-scroll h-full overflow-y-auto overflow-x-hidden [overflow-anchor:none]"
        role="log"
        tabIndex={0}
        aria-label="会话消息"
        aria-live="polite"
        aria-busy={state.loadingHistory || (state.running && !pending.length)}
      >
        <div className="mx-auto flex w-full max-w-chat-column flex-col gap-5 px-3 py-5 sm:px-5">
          {threadId && state.hasPagedHistory && (
            <div className="flex min-h-control-sm flex-col items-center justify-center gap-1 text-xs text-muted-foreground">
              {state.historyError && (
                <span role="alert" className="max-w-full break-words text-center text-destructive">
                  {state.historyError}
                </span>
              )}
              {state.nextPageToken ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={state.loadingHistory}
                  onClick={() => {
                    stopFollowing();
                    void loadEarlierKernelHistory(threadId);
                  }}
                >
                  {state.loadingHistory ? (
                    <Loader2 aria-hidden className="motion-safe:animate-spin" />
                  ) : state.historyError ? (
                    <RotateCcw aria-hidden />
                  ) : (
                    <ChevronUp aria-hidden />
                  )}
                  {state.loadingHistory
                    ? "正在加载…"
                    : state.historyError
                      ? "重新加载"
                      : "加载更早消息"}
                </Button>
              ) : (
                <span>已到会话开头</span>
              )}
            </div>
          )}
          {virtual ? (
            <div className="relative w-full" style={{ height: rows.getTotalSize() }}>
              {rows.getVirtualItems().map((row) => (
                <div
                  key={row.key}
                  data-index={row.index}
                  ref={rows.measureElement}
                  className="absolute start-0 top-0 w-full pb-6"
                  style={{ transform: `translateY(${row.start}px)` }}
                >
                  {renderListItem(historyItems[row.index])}
                </div>
              ))}
            </div>
          ) : (
            historyItems.map(renderListItem)
          )}
          {groupKernelAssistantTurns(pending).map(renderListItem)}

          {state.running &&
            !pending.length &&
            !state.blocks.some((b) => b.type === "agent" && b.streaming) && (
              <div
                className="ml-10 flex items-center gap-2 text-xs text-muted-foreground"
                role="status"
              >
                <Loader2
                  className="h-3.5 w-3.5 motion-safe:animate-spin text-primary motion-reduce:animate-none"
                  aria-hidden
                />
                <span>思考与执行中…</span>
              </div>
            )}

          {state.error && threadId && (
            <div
              className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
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
