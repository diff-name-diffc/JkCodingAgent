import { memo, useEffect, useState } from "react";
import { AlertTriangle, HelpCircle, CheckCircle2 } from "lucide-react";
import type { UserInputBlock } from "../../kernel/chat-types";
import { resolveKernelUserInput } from "../../kernel/thread-store";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

/**
 * 内核 `userInput`（审批 / 澄清）卡片：
 * - `status === 'pending'` 时置底浮动，显示倒计时、推荐选项徽标与自由文本回复；
 * - 已回答/超时/取消后展示精简结论。
 */
export const KernelUserInputCard = memo(function KernelUserInputCard({
  threadId,
  block,
}: {
  threadId: string;
  block: UserInputBlock;
}) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isPending = block.status === "pending";
  const isApproval = block.kind === "approval";

  useEffect(() => {
    if (!isPending || block.timeoutMs <= 0) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isPending, block.timeoutMs]);

  const remainingSec =
    isPending && block.timeoutMs > 0
      ? Math.max(0, Math.ceil((block.requestedAtMs + block.timeoutMs - nowMs) / 1000))
      : null;

  const submitOption = async (optionId: string) => {
    setSubmitting(true);
    setError(null);
    try {
      await resolveKernelUserInput({ threadId, callId: block.callId, optionId });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const submitText = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setSubmitting(true);
    setError(null);
    try {
      await resolveKernelUserInput({ threadId, callId: block.callId, text: trimmed });
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (!isPending) {
    const selectedLabel = block.selectedOptionId
      ? block.options.find((opt) => opt.id === block.selectedOptionId)?.label
      : undefined;
    return (
      <div className="pl-[60px]">
        <div className="flex items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{block.question}</span>
          <span className="shrink-0">
            {block.answer || selectedLabel || block.selectedOptionId || block.status}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="pl-[60px]">
      <div
        role="region"
        aria-label={isApproval ? "需要审批确认" : "需要补充信息"}
        className={cn(
          "rounded-lg border p-3.5 text-sm shadow-sm",
          isApproval ? "border-amber-500/40 bg-amber-500/5" : "border-primary/40 bg-primary/5",
        )}
      >
        <div className="mb-2 flex items-center gap-2 text-xs font-medium text-foreground">
          {isApproval ? (
            <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden />
          ) : (
            <HelpCircle className="h-4 w-4 text-primary" aria-hidden />
          )}
          <span>{isApproval ? "需要审批确认" : "等待你的回复"}</span>
          {remainingSec !== null && (
            <span className="ml-auto tabular-nums text-[11px] font-normal text-muted-foreground">
              剩余 {remainingSec}s
            </span>
          )}
        </div>
        <p className="m-0 mb-3 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground">
          {block.question}
        </p>

        {block.options.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {block.options.map((opt) => (
              <Button
                key={opt.id}
                type="button"
                size="sm"
                variant={opt.recommended ? "default" : "outline"}
                disabled={submitting}
                title={opt.description ?? undefined}
                onClick={() => void submitOption(opt.id)}
              >
                {opt.label}
                {opt.recommended && <span className="ml-1 text-[10px] opacity-80">推荐</span>}
              </Button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={block.options.length > 0 ? "或输入自定义回复…" : "输入回复…"}
            disabled={submitting}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void submitText();
              }
            }}
          />
          <Button
            type="button"
            size="sm"
            disabled={submitting || !text.trim()}
            onClick={() => void submitText()}
          >
            提交
          </Button>
        </div>

        {error && <p className="m-0 mt-2 text-xs text-destructive">{error}</p>}
      </div>
    </div>
  );
});
