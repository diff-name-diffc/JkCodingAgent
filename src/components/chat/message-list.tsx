import * as React from "react";
import { elementScroll, useVirtualizer } from "@tanstack/react-virtual";
import { useAutoScroll } from "../../hooks/use-auto-scroll";
import type {
  DispatcherMessage,
  DispatcherToolArtifactRef,
  ModelCategory,
  PythonCodeRunRecord,
} from "../../types";
import { useLiveSessionStateReadonly } from "../dispatcher-chat/useLiveSessionState";
import { cn } from "../../lib/cn";
import { isModelNotConfiguredError } from "../../lib/run-error-classify";
import { Button } from "../ui/button";
import { EmptyChatState } from "./empty-chat-state";
import type { ChatEmptyStateContent } from "./chat-empty-content";
import { MessageItem } from "./message-item";
import { buildItems, projectLiveMessageItems, type MessageDisplayItem } from "./message-projection";
import { OVERSCAN_ROWS, ROW_ESTIMATE_PX, shouldUseWindowing } from "./message-list-metrics";
import { RowUiStateProvider, useRowUiStateStore } from "./row-ui-state";
import { useCopyOnSelect } from "./use-copy-on-select";
import { useFailedToolCopyShortcut } from "./use-failed-tool-copy-shortcut";
import type { ToolActivityItem } from "../dispatcher-chat/tool-activity";

/**
 * Scrollable message list with streaming-aware auto-scroll.
 *
 * Layout contract: the parent must give this component a bounded height
 * (flex-1 + min-h-0 inside <ChatShell />). The list owns its own vertical
 * scroll via the auto-scroll hook.
 *
 * Auto-follow logic (see use-auto-scroll.ts):
 *   - When the user is at the bottom, new streaming content pushes the view.
 *   - When the user scrolls up, follow stops; reaching the bottom resumes it.
 *
 * 窗口化（UI-24b-3）：>300 条时启用 @tanstack/react-virtual 动态测量——
 * estimateSize 只作首帧初值，每行挂载后经 measureElement（ResizeObserver）
 * 实测修正，替换 24a 时代「固定 180px 估高 + spacer」的跳读/空白根因
 * （审计 A11）。行卸载丢失的展开态由 RowUiStateProvider 的行级 store 恢复
 * （UI-24b-1）；跟随由 DOM 级 useAutoScroll 承担；虚拟列表的测量补偿
 * 经 scrollToFn 同步位置基线，避免被误判为用户滚动。
 */
export interface MessageListProps {
  sessionId: string | null;
  messages: DispatcherMessage[];
  pythonRunRecords?: Record<string, PythonCodeRunRecord>;
  onRunPython?: (target: {
    messageId: string;
    codeBlockIndex: number;
    code: string;
    codeHash: string;
  }) => void;
  onCopyMessage?: (text: string) => void;
  onRegenerateFromMessage?: (message: DispatcherMessage) => void;
  onEditMessage?: (message: DispatcherMessage) => void;
  onOpenArtifact?: (artifact: DispatcherToolArtifactRef) => void;
  onOpenSubAgent?: (tool: ToolActivityItem) => void;
  onPickPrompt?: (prompt: string) => void;
  /**
   * 「模型未配置」类错误的深链回调（UI-25 遗留 c；第四批扩展到工具级）。
   * run 级：runError 块命中分类且回调存在时渲染「配置模型」按钮，无参调用
   * 由发起点回退默认分类（主聊天/项目 = text）。工具级：回调透传至
   * MessageItem → ToolCallList，工具卡 errorText 命中时按错误串推断分类
   * 调用（inferModelNotConfiguredCategory）。缺省则两处均仅展示错误文案
   * （向后兼容其余 MessageList 调用方，如架构助手另有深链）。
   */
  onConfigureModel?: (category?: ModelCategory) => void;
  /** 领域化空态文案（UI-15 A06）：不传则用通用聊天欢迎语。 */
  emptyState?: ChatEmptyStateContent;
  /**
   * 是否注册列表级应用快捷键（缺省 false，opt-in）。目前只有失败工具详情复制
   * （`Mod+Shift+E`）。必须由「当前可见」的消息表面显式传 true；隐藏工作区
   * （多项目保活）与保活隐藏 pane 一律 false——隐藏实例仍在渲染且 items 是
   * 全量历史，不门控会让每个保活会话各挂一份 window 监听，同一次按键叠加
   * 触发多次复制与 toast。
   */
  shortcutsEnabled?: boolean;
  className?: string;
}

/** EmptyChatState 的领域化覆盖项（全部可选）。权威定义在 chat-empty-content。 */
export type { ChatEmptyStateContent };

export function MessageList(props: MessageListProps) {
  const rowUiState = useRowUiStateStore();
  return (
    <RowUiStateProvider value={rowUiState}>
      <MessageListInner {...props} />
    </RowUiStateProvider>
  );
}

function MessageListInner({
  sessionId,
  messages,
  pythonRunRecords,
  onRunPython,
  onCopyMessage,
  onRegenerateFromMessage,
  onEditMessage,
  onOpenArtifact,
  onOpenSubAgent,
  onPickPrompt,
  onConfigureModel,
  emptyState,
  shortcutsEnabled,
  className,
}: MessageListProps) {
  // 流式 live state 在此订阅（而非经 ChatShell 下传）：token 流的每帧
  // 合帧通知只重渲染本组件（memo 化的历史行不受影响），外壳/侧栏/输入区
  // 在整个流式期间保持静止。
  const liveState = useLiveSessionStateReadonly(sessionId);

  const historyItems = React.useMemo(() => buildItems(messages), [messages]);
  const items = React.useMemo(
    () => projectLiveMessageItems(historyItems, liveState, sessionId),
    [historyItems, liveState, sessionId],
  );

  const isStreaming = Boolean(liveState && (liveState.hasPendingRun || liveState.isLoading));

  // 失败工具复制（Mod+Shift+E）：必须在 isEmpty 早退之前调用，保证 hooks
  // 顺序稳定（空态/有消息两态都会走到这里）。items 每帧换新数组，
  // hook 内部走 ref 存最新值。未显式开启的列表不注册（fail-safe）。
  useFailedToolCopyShortcut(items, { enabled: shortcutsEnabled === true });

  const { containerRef, adjustScrollPosition } = useAutoScroll(sessionId);
  const handleCopyOnSelect = useCopyOnSelect();

  // useAutoScroll 的 containerRef 是回调 ref；本地组合 ref 供 virtualizer 的
  // getScrollElement 读取（挂载后由 measure() effect 触发 virtualizer 感知）。
  const scrollElementRef = React.useRef<HTMLDivElement | null>(null);
  const attachContainerRef = React.useCallback(
    (element: HTMLDivElement | null) => {
      scrollElementRef.current = element;
      containerRef(element);
    },
    [containerRef],
  );

  const useWindowing = shouldUseWindowing(items.length);
  const virtualizer = useVirtualizer({
    count: useWindowing ? items.length : 0,
    getScrollElement: () => scrollElementRef.current,
    estimateSize: () => ROW_ESTIMATE_PX,
    overscan: OVERSCAN_ROWS,
    scrollToFn: (offset, options, instance) => {
      adjustScrollPosition(() => elementScroll(offset, options, instance));
    },
  });

  // 历史变更或行数变化时清空索引测量；当前轮次的 token 增长由行级
  // ResizeObserver 更新，不能因 live 投影的新数组而逐 token 清空缓存。
  React.useEffect(() => {
    virtualizer.measure();
  }, [historyItems, items.length, virtualizer]);

  const isEmpty = items.length === 0 && !liveState?.runError;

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

  const renderRow = (item: MessageDisplayItem) => (
    <MessageItem
      key={item.id}
      item={item}
      pythonRunRecords={pythonRunRecords}
      onRunPython={onRunPython}
      onCopyMessage={onCopyMessage}
      onRegenerateFromMessage={onRegenerateFromMessage}
      onEditMessage={item.kind === "user" ? onEditMessage : undefined}
      onOpenArtifact={onOpenArtifact}
      onOpenSubAgent={onOpenSubAgent}
      onConfigureModel={onConfigureModel}
    />
  );

  // 行间距语义对齐非窗口化路径的 gap-6（24px）：窗口化下 gap 不参与绝对
  // 定位，改为烘焙进行高——每行 pb-6，由 measureElement 一并实测。
  const virtualRows = useWindowing
    ? virtualizer.getVirtualItems().map((virtualRow) => {
        const item = items[virtualRow.index];
        return (
          <div
            key={item.id}
            ref={virtualizer.measureElement}
            data-index={virtualRow.index}
            className="absolute inset-x-0 top-0 pb-6"
            style={{ transform: `translateY(${virtualRow.start}px)` }}
          >
            {renderRow(item)}
          </div>
        );
      })
    : null;

  return (
    <div className={cn("relative min-h-0 flex-1", className)}>
      <div
        ref={attachContainerRef}
        className="chat-scroll h-full overflow-y-auto overflow-x-hidden"
        role="log"
        tabIndex={0}
        aria-label="会话消息"
        style={{ overflowAnchor: "none" }}
        aria-live="polite"
        aria-busy={isStreaming}
        onMouseUp={handleCopyOnSelect}
      >
        {/* 外层 column 是 useAutoScroll ResizeObserver 的观察目标
            （firstElementChild）：窗口化时行高实测修正与当前轮次增长都
            体现为它的高度变化，pinned 跟随据此触发。 */}
        <div className={cn("chat-prose flex flex-col py-6", !useWindowing && "gap-6")}>
          {useWindowing ? (
            <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
              {virtualRows}
            </div>
          ) : (
            items.map(renderRow)
          )}

          {liveState?.runError && (
            <div
              className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm"
              role="alert"
            >
              <div className="flex flex-col gap-2">
                <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-destructive">
                  错误：{liveState.runError}
                </p>
                {onConfigureModel && isModelNotConfiguredError(liveState.runError) && (
                  <div>
                    <Button variant="outline" size="sm" onClick={() => onConfigureModel()}>
                      配置模型
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
