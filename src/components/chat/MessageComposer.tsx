import { useState, type ComponentProps, type ReactNode } from "react";
import { ArrowUp, Loader2, SendHorizontal, Square } from "lucide-react";
import { cancelKernelTurn, compactKernelThread } from "../../kernel/thread-store";
import { isImeComposing } from "../../lib/keyboard-bindings";
import { toast } from "../Toast";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { ContextUsage } from "./ContextUsage";
import { ModelSelector, type ConversationModel } from "./model-selector";

interface Props {
  threadId: string | null;
  model: ConversationModel;
  input: Pick<
    ComponentProps<typeof Textarea>,
    "value" | "onChange" | "onPaste" | "readOnly" | "ref" | "placeholder"
  >;
  running: boolean;
  canSubmit: boolean;
  onSubmit: () => void;
  allowSteer?: boolean;
  leading?: ReactNode;
  children?: ReactNode;
}

export function MessageComposer({
  threadId,
  model,
  input,
  running,
  canSubmit,
  onSubmit,
  allowSteer,
  leading,
  children,
}: Props) {
  const [stopping, setStopping] = useState(false);
  const enabled = canSubmit && !stopping && (running ? allowSteer : model.ready && !model.disabled);

  async function stop() {
    if (!threadId) return;
    setStopping(true);
    try {
      if (!(await cancelKernelTurn(threadId))) toast.warning("当前回合已结束或无法停止。");
    } catch (error) {
      toast.error("停止失败：" + String(error));
    } finally {
      setStopping(false);
    }
  }
  return (
    <form
      className="@container mx-auto w-full max-w-chat-column shrink-0 px-3 pb-3 pt-1 sm:px-5 sm:pb-5 short-height:pb-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (enabled) onSubmit();
      }}
    >
      <div className="rounded-xl border border-control-border bg-card backdrop-blur-glass backdrop-saturate-150 p-2 shadow-md motion-safe:transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
        {children}
        <Textarea
          data-prompt-input="true"
          rows={2}
          aria-label="消息"
          className="chat-scroll max-h-52 min-h-14 resize-none border-0 bg-transparent px-2 py-1.5 text-md leading-6 focus-visible:outline-none [field-sizing:content] short-height:max-h-28 short-height:min-h-10"
          {...input}
          onKeyDown={(event) => {
            if (isImeComposing(event) || event.shiftKey || event.key !== "Enter") return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
        />
        <div className="flex flex-wrap items-center gap-1">
          {leading}
          <ModelSelector {...model} />
          <div className="ms-auto flex items-center gap-1.5">
            {threadId && (
              <ContextUsage
                threadId={threadId}
                running={running}
                onCompact={() => compactKernelThread(threadId, model.activeEntryId)}
              />
            )}
            {running ? (
              <>
                {allowSteer && (
                  <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    disabled={!enabled}
                    title="向当前回合补充文字"
                    aria-label="发送纠偏"
                  >
                    <SendHorizontal />
                    <span className="hidden @md:inline">纠偏</span>
                  </Button>
                )}
                <Button
                  size="icon"
                  variant="destructive"
                  className="rounded-full"
                  aria-label="停止生成"
                  title="停止生成"
                  onClick={() => void stop()}
                  disabled={stopping}
                >
                  {stopping ? (
                    <Loader2 className="motion-safe:animate-spin" />
                  ) : (
                    <Square fill="currentColor" />
                  )}
                </Button>
              </>
            ) : !model.ready && model.activeEntryId ? (
              <Button
                variant="outline"
                size="sm"
                onClick={model.onConfigureModel}
                title="请填写模型名称、服务地址和 API Key"
              >
                补全配置
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon"
                className="rounded-full"
                aria-label="发送消息"
                disabled={!enabled}
                title={model.ready ? "发送（Enter）" : "请先选择可用模型"}
              >
                <ArrowUp />
              </Button>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
