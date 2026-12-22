import { memo, useEffect, useRef, type ReactNode } from "react";
import { ChevronRight, Layers, Loader2 } from "lucide-react";
import type { PythonCodeRunRecord } from "../../types";
import type { KernelBlock } from "../../kernel/chat-types";
import type { KernelRenderEntry } from "../../kernel/step-projection";
import { KernelDraftMessage } from "./KernelDraftMessage";
import { KernelReasoningGroup, KernelToolGroup } from "./KernelToolGroup";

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
 * 回合段执行过程容器：
 * - 内部按模型步顺序渲染 `think → 工具活动 → 草稿正文`（think 与工具活动各自默认折叠）；
 * - 未出现最终结论且回合运行中时默认展开；最终结论出现或回合结束后默认折叠全部。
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

  return (
    <div className="pl-[60px]">
      <details
        ref={detailsRef}
        open={entry.defaultOpen}
        className="group/proc rounded-lg border border-border/60 bg-muted/20"
      >
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ChevronRight
            aria-hidden
            className="h-3.5 w-3.5 shrink-0 transition-transform group-open/proc:rotate-90 motion-reduce:transition-none"
          />
          <Layers aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span>执行过程</span>
          {entry.reasoningCount > 0 && (
            <span className="font-normal tabular-nums opacity-80">思考 {entry.reasoningCount}</span>
          )}
          {entry.toolCount > 0 && (
            <span className="font-normal tabular-nums opacity-80">工具 {entry.toolCount}</span>
          )}
          {entry.draftCount > 0 && (
            <span className="font-normal tabular-nums opacity-80">草稿 {entry.draftCount}</span>
          )}
          {entry.runningTools > 0 && (
            <span className="inline-flex items-center gap-1 text-primary">
              <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />
              {entry.runningTools} 进行中
            </span>
          )}
          {entry.errorTools > 0 && (
            <span className="text-destructive">{entry.errorTools} 失败</span>
          )}
        </summary>

        <div className="space-y-4 border-t border-border/50 p-3">
          {entry.steps.map((step) => (
            <div
              key={step.key}
              className="space-y-2 border-t border-border/30 pt-3 first:border-t-0 first:pt-0"
            >
              {step.summaries.length > 0 && (
                <KernelReasoningGroup summaries={step.summaries} indented={false} />
              )}
              {step.tools.length > 0 && (
                <KernelToolGroup threadId={threadId} items={step.tools} indented={false} />
              )}
              {step.drafts.map((draft) => (
                <div
                  key={draft.id}
                  className="rounded-lg border border-border/40 bg-background/60 px-3 py-1.5"
                >
                  <KernelDraftMessage
                    block={draft}
                    showAvatar={false}
                    pythonRunRecords={pythonRunRecords}
                    onRunPython={onRunPython}
                  />
                </div>
              ))}
              {step.extras.map((extra) => (
                <div key={`extra:${extra.id}`}>{renderExtra(extra)}</div>
              ))}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
});
