import { memo, useEffect, useState } from "react";
import { AlertTriangle, HelpCircle, CheckCircle2, CircleSlash } from "lucide-react";
import type { UserInputBlock } from "../../kernel/chat-types";
import { resolveKernelUserInput } from "../../kernel/thread-store";
import { cn } from "../../lib/cn";
import { isImeComposing } from "../../lib/keyboard-bindings";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

const RESOLVED_LABELS: Record<string, string> = {
  answered: "已回复",
  timed_out: "已超时",
  timeout: "已超时",
  cancelled: "已取消",
  deadline_exceeded: "已超出时限",
  interrupted: "已中断",
};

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
  const pending = block.status === "pending";
  const approval = block.kind === "approval";
  const remainingSec =
    pending && block.timeoutMs > 0
      ? Math.max(0, Math.ceil((block.requestedAtMs + block.timeoutMs - nowMs) / 1000))
      : null;
  const ticking = remainingSec != null && remainingSec > 0;
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  async function submit(optionId?: string) {
    if (submitting || (!optionId && !text.trim())) return;
    setSubmitting(true);
    setError(null);
    try {
      const accepted = await resolveKernelUserInput({
        threadId,
        callId: block.callId,
        ...(optionId ? { optionId } : { text: text.trim() }),
      });
      if (!accepted) {
        setError("回复未被接受。请求可能已结束，或该选项已失效。");
        return;
      }
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (!pending) {
    const answer =
      block.answer ||
      block.options.find((opt) => opt.id === block.selectedOptionId)?.label ||
      block.selectedOptionId;
    const Icon = block.status === "answered" ? CheckCircle2 : CircleSlash;
    return (
      <div className="flex flex-wrap items-start gap-2 rounded-md border border-border-subtle bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 grow basis-44 break-words">{block.question}</span>
        <span className="min-w-0 break-words text-foreground-secondary">
          {RESOLVED_LABELS[block.status] ?? block.status}
          {block.automatic && " · 自动处理"}
          {answer && ` · ${answer}`}
        </span>
      </div>
    );
  }
  return (
    <section
      aria-label={approval ? "需要审批确认" : "需要补充信息"}
      className={cn(
        "min-w-0 space-y-3 rounded-lg border p-3.5",
        approval ? "border-warning/40 bg-warning/5" : "border-primary-border bg-primary/5",
      )}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-foreground">
        {approval ? (
          <AlertTriangle className="size-4 text-warning" aria-hidden />
        ) : (
          <HelpCircle className="size-4 text-primary" aria-hidden />
        )}
        <span>{approval ? "需要审批确认" : "等待你的回复"}</span>
        {remainingSec !== null && (
          <span className="ms-auto text-2xs font-normal tabular-nums text-muted-foreground">
            {remainingSec > 0 ? `剩余 ${remainingSec} 秒` : "等待内核确认"}
          </span>
        )}
      </div>
      <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
        {block.question}
      </p>
      {block.options.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {block.options.map((opt) => (
            <Button
              key={opt.id}
              variant={opt.recommended ? "default" : "outline"}
              className="h-auto min-h-control-lg max-w-full whitespace-normal py-1.5 text-left"
              disabled={submitting}
              title={opt.description ?? undefined}
              onClick={() => void submit(opt.id)}
            >
              <span className="min-w-0 break-words">{opt.label}</span>
              {opt.recommended && <span className="shrink-0 text-2xs">推荐</span>}
            </Button>
          ))}
        </div>
      )}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input
          value={text}
          className="min-w-0"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (isImeComposing(e) && e.key === "Enter") e.preventDefault();
          }}
          placeholder={block.options.length ? "或输入自定义回复…" : "输入回复…"}
          disabled={submitting}
          aria-label="回复内容"
        />
        <Button
          type="submit"
          variant={block.options.length ? "outline" : "default"}
          className="h-control-lg"
          disabled={submitting || !text.trim()}
        >
          提交
        </Button>
      </form>
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  );
});
