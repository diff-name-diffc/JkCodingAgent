import { memo, useEffect, useMemo, useRef, type ReactNode } from "react";
import { ChevronRight, Layers, Loader2 } from "lucide-react";
import type { PythonCodeRunRecord } from "../../types";
import type { KernelBlock } from "../../kernel/chat-types";
import { groupKernelProcessItems, type KernelRenderEntry } from "../../kernel/step-projection";
import { KernelDraftMessage } from "./KernelDraftMessage";
import {
  KernelActivityGroup,
  KernelReasoningGroup,
  KernelToolGroup,
  ToolItemsList,
  ToolSummary,
} from "./KernelToolGroup";

type ProcessEntry = Extract<KernelRenderEntry, { kind: "process" }>;

export interface KernelProcessGroupProps {
  entry: ProcessEntry;
  threadId: string;
  renderExtra: (block: KernelBlock) => ReactNode;
  pythonRunRecords?: Record<string, PythonCodeRunRecord>;
  onRunPython?: (target: {
    messageId: string;
    codeBlockIndex: number;
    code: string;
    codeHash: string;
  }) => void;
}

/**
 * 回合段执行过程容器（业界时间轴式轻量渲染，无嵌套卡片）：
 * - 过程行无边框，展开后内容走左侧细线时间轴；
 * - 连续无正文的 think + 工具活动合并折叠为单个披露行，带正文的步骤只保留
 *   默认收起的紧凑 think/工具行与无框 Markdown 正文；
 * - 未出现最终结论且回合运行中时默认展开；最终结论出现或回合结束后默认折叠全部；
 * - 手动展开/折叠不受后续流式刷新干扰（仅在 defaultOpen 跃迁时同步一次原生 open）。
 */
export const KernelProcessGroup = memo(function KernelProcessGroup({
  entry,
  threadId,
  renderExtra,
  pythonRunRecords,
  onRunPython,
}: KernelProcessGroupProps) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const lastDefaultOpenRef = useRef(entry.defaultOpen);

  useEffect(() => {
    if (lastDefaultOpenRef.current !== entry.defaultOpen) {
      lastDefaultOpenRef.current = entry.defaultOpen;
      if (detailsRef.current) detailsRef.current.open = entry.defaultOpen;
    }
  }, [entry.defaultOpen]);

  const items = useMemo(() => groupKernelProcessItems(entry.steps), [entry.steps]);

  if (items.length === 0) return null;
  // 只有工具时直接列出结果，避免「执行过程 → 工具活动」重复折叠同一组调用。
  const toolsOnly =
    items.length === 1 && items[0].kind === "activity" && !entry.reasoningCount
      ? items[0].tools
      : null;

  return (
    <details ref={detailsRef} open={entry.defaultOpen} className="group/proc min-w-0 sm:ms-10">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg px-2 py-1.5 -ml-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="h-3.5 w-3.5 shrink-0 transition-transform group-open/proc:rotate-90 motion-reduce:transition-none"
        />
        <Layers aria-hidden className="h-3.5 w-3.5 shrink-0" />
        <span className="text-foreground/85">执行过程</span>
        {entry.reasoningCount > 0 && (
          <span className="font-normal tabular-nums text-muted-foreground/85">
            思考 {entry.reasoningCount}
          </span>
        )}
        {entry.toolCount > 0 && (
          <span className="font-normal tabular-nums text-muted-foreground/85">
            · 工具 {entry.toolCount}
          </span>
        )}
        {entry.draftCount > 0 && (
          <span className="font-normal tabular-nums text-muted-foreground/85">
            · 正文 {entry.draftCount}
          </span>
        )}
        {toolsOnly && <ToolSummary items={toolsOnly} />}
        {!toolsOnly && entry.runningTools > 0 && (
          <span className="inline-flex items-center gap-1 text-primary">
            <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />
            {entry.runningTools} 进行中
          </span>
        )}
        {!toolsOnly && entry.errorTools > 0 && (
          <span className="text-destructive">{entry.errorTools} 失败</span>
        )}
      </summary>

      <div className="mt-1 space-y-2.5 pb-1 sm:ms-2 sm:border-s sm:border-border-subtle sm:ps-4">
        {toolsOnly ? (
          <ToolItemsList threadId={threadId} items={toolsOnly} />
        ) : (
          items.map((item) => {
            if (item.kind === "activity") {
              return (
                <KernelActivityGroup
                  key={item.key}
                  threadId={threadId}
                  reasoningCount={item.reasoningCount}
                  summaries={item.summaries}
                  tools={item.tools}
                />
              );
            }
            const { step } = item;
            return (
              <div key={item.key}>
                {step.summaries.length > 0 && <KernelReasoningGroup summaries={step.summaries} />}
                {step.tools.length > 0 && (
                  <KernelToolGroup threadId={threadId} items={step.tools} />
                )}
                {step.drafts.map((draft) => (
                  <div key={draft.id} className="pt-1">
                    <KernelDraftMessage
                      block={draft}
                      showAvatar={false}
                      pythonRunRecords={pythonRunRecords}
                      onRunPython={onRunPython}
                    />
                  </div>
                ))}
                {step.extras.map((extra) => (
                  <div key={`extra:${extra.id}`} className="pt-1">
                    {renderExtra(extra)}
                  </div>
                ))}
              </div>
            );
          })
        )}
      </div>
    </details>
  );
});
