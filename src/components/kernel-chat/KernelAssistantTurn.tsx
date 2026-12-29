import { memo, type ReactNode } from "react";
import type { PythonRunnerBinding } from "../../types";
import type { AgentBlock, KernelBlock } from "../../kernel/chat-types";
import type { KernelRenderEntry } from "../../kernel/step-projection";
import { ChatAvatar } from "../chat/chat-avatar";
import { KernelDraftMessage } from "./KernelDraftMessage";
import { KernelProcessGroup } from "./KernelProcessGroup";

type ProcessEntry = Extract<KernelRenderEntry, { kind: "process" }>;

interface Props {
  process: ProcessEntry | null;
  conclusion: AgentBlock | null;
  threadId: string;
  renderExtra: (block: KernelBlock) => ReactNode;
  pythonRunner?: PythonRunnerBinding;
}

export const KernelAssistantTurn = memo(function KernelAssistantTurn({
  process,
  conclusion,
  threadId,
  renderExtra,
  pythonRunner,
}: Props) {
  const active = Boolean(process?.running || conclusion?.streaming);
  return (
    <div className="flex min-w-0 items-start gap-3">
      <ChatAvatar role="assistant" active={active} className="mt-0.5" />
      <div className="min-w-0 flex-1 space-y-2">
        {process && (
          <KernelProcessGroup
            entry={process}
            threadId={threadId}
            renderExtra={renderExtra}
            pythonRunner={pythonRunner}
          />
        )}
        {conclusion && (
          <KernelDraftMessage block={conclusion} showAvatar={false} pythonRunner={pythonRunner} />
        )}
      </div>
    </div>
  );
});
