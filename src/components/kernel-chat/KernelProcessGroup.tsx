import { memo, useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Layers } from "lucide-react";
import type { PythonCodeRunRecord, PythonCodeRunTarget } from "../../types";
import type { KernelBlock } from "../../kernel/chat-types";
import { groupKernelProcessItems, type KernelRenderEntry } from "../../kernel/step-projection";
import { KernelDraftMessage } from "./KernelDraftMessage";
import { KernelToolGroup, ToolSummary } from "./KernelToolGroup";

interface Props {
  entry: Extract<KernelRenderEntry, { kind: "process" }>;
  threadId: string;
  renderExtra: (block: KernelBlock) => ReactNode;
  pythonRunRecords?: Record<string, PythonCodeRunRecord>;
  onRunPython?: (target: PythonCodeRunTarget) => void;
}

/** 结论出现时收起过程。关闭的历史回合只渲染摘要，避免提前挂载长输出与附件。 */
export const KernelProcessGroup = memo(function KernelProcessGroup({
  entry,
  threadId,
  renderExtra,
  pythonRunRecords,
  onRunPython,
}: Props) {
  const [open, setOpen] = useState(entry.defaultOpen);
  useEffect(() => setOpen(entry.defaultOpen), [entry.defaultOpen]);
  const { tools, reasoningCount, draftCount } = entry;
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group/proc min-w-0 sm:ms-10"
    >
      <summary className="flex min-h-control-md cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-lg py-1.5 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-control-touch [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-icon-sm shrink-0 group-open/proc:rotate-90" />
        <Layers aria-hidden className="size-icon-sm shrink-0" />
        <span className="text-sm font-medium text-foreground-secondary">
          {entry.running ? "执行中" : "执行过程"}
        </span>
        {reasoningCount > 0 && <span>思考 {reasoningCount}</span>}
        {tools.length > 0 && <span>工具 {tools.length}</span>}
        {draftCount > 0 && <span>草稿 {draftCount}</span>}
        <ToolSummary items={tools} />
      </summary>
      {open && (
        <div className="mt-1 space-y-3 sm:ms-1.5 sm:border-s sm:border-border sm:ps-4">
          {groupKernelProcessItems(entry.steps).map((item) => {
            const { tools, summaries } = item.kind === "step" ? item.step : item;
            return (
              <div key={item.key} className="min-w-0 space-y-2">
                {summaries.length > 0 && (
                  <div className="chat-scroll max-h-40 space-y-1 overflow-y-auto text-xs leading-5 text-muted-foreground">
                    {summaries.map((summary, index) => (
                      <p key={index} className="whitespace-pre-wrap break-words">
                        {summary}
                      </p>
                    ))}
                  </div>
                )}
                <KernelToolGroup threadId={threadId} items={tools} />
                {item.kind === "step" && (
                  <>
                    {item.step.drafts.map((draft) => (
                      <KernelDraftMessage
                        key={draft.id}
                        block={draft}
                        showAvatar={false}
                        pythonRunRecords={pythonRunRecords}
                        onRunPython={onRunPython}
                      />
                    ))}
                    {item.step.extras.map(renderExtra)}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </details>
  );
});
