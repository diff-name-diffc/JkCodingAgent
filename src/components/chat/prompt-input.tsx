import { useRef, useState, type Ref } from "react";
import { Loader2, Paperclip, Shield, ShieldCheck, X } from "lucide-react";
import { useKernelAutoApprove } from "../../kernel/auto-approve";
import {
  cancelKernelPendingInput,
  setKernelAutoApprove,
  steerKernelTurn,
  submitKernelTurn,
  useKernelThreadStore,
} from "../../kernel/thread-store";
import { cn } from "../../lib/cn";
import { editDraft, useDraft } from "../../stores/composer-store";
import { MarkdownImage } from "../markdown/MarkdownImage";
import { toast } from "../Toast";
import { Button } from "../ui/button";
import { attachFiles } from "./attachments";
import { clipboardFiles } from "./file-attachments";
import { MessageComposer } from "./MessageComposer";
import type { ConversationModel } from "./model-selector";

interface PromptInputProps {
  threadId: string;
  inputRef: Ref<HTMLTextAreaElement>;
  imagesOnly: boolean;
  model: ConversationModel;
}

function PendingInputs({ threadId }: { threadId: string }) {
  const pending = useKernelThreadStore((state) => state.threads[threadId]?.pendingSteers);
  return pending?.map((item, i) => {
    const id = item.origin?.requestId;
    return (
      <div
        key={id ?? i}
        className="mb-1 flex items-center gap-1 rounded-md border border-primary-border bg-primary-subtle px-2 text-xs text-link"
      >
        <span className="min-w-0 grow truncate py-1" title={item.text}>
          等待纠偏 · {item.text}
        </span>
        {id && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="撤回纠偏"
            onClick={() =>
              void cancelKernelPendingInput(threadId, id).catch((error) =>
                toast.error(String(error)),
              )
            }
          >
            <X />
          </Button>
        )}
      </div>
    );
  });
}

export function PromptInput({ threadId, inputRef, imagesOnly, model }: PromptInputProps) {
  const { text, images, uploading } = useDraft(threadId);
  const running = useKernelThreadStore((state) => !!state.threads[threadId]?.running);
  const autoApprove = useKernelAutoApprove(threadId);
  const [steering, setSteering] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const canSubmit =
    !uploading && !steering && (running ? !!text.trim() : !!text.trim() || images.length > 0);
  const attachLabel = imagesOnly ? "添加图片" : "添加文件或图片";

  function setText(value: string) {
    editDraft(threadId, (draft) => ({ ...draft, text: value }));
  }

  async function send() {
    if (!canSubmit) return;
    if (running) {
      setSteering(true);
      try {
        await steerKernelTurn(threadId, text.trim());
        // 纠偏只接收文本。图片与新输入的内容留给下一回合。
        editDraft(threadId, (draft) => (draft.text === text ? { ...draft, text: "" } : draft));
      } catch (error) {
        toast.error("纠偏失败：" + String(error));
      } finally {
        setSteering(false);
      }
      return;
    }
    if (useKernelThreadStore.getState().threads[threadId]?.running) return;
    void submitKernelTurn({
      threadId,
      text: text.trim(),
      imageIds: images,
      modelLibraryId: model.activeEntryId,
    });
    editDraft(threadId, (draft) => ({ ...draft, text: "", images: [] }));
  }

  return (
    <MessageComposer
      threadId={threadId}
      model={model}
      running={running}
      allowSteer
      canSubmit={canSubmit}
      onSubmit={send}
      input={{
        ref: inputRef,
        value: text,
        placeholder: running ? "补充说明，按 Enter 纠偏…" : "输入消息，Shift + Enter 换行",
        onChange: (event) => setText(event.target.value),
        onPaste: (event) => {
          const files = clipboardFiles(event.clipboardData);
          if (!files.length) return;
          event.preventDefault();
          void attachFiles(threadId, files, imagesOnly);
        },
      }}
      leading={
        <>
          <input
            ref={picker}
            hidden
            multiple
            type="file"
            accept={imagesOnly ? "image/*" : undefined}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              void attachFiles(threadId, files, imagesOnly);
            }}
          />
          <Button
            size="icon"
            variant="ghost"
            title={attachLabel}
            aria-label={attachLabel}
            disabled={!!uploading}
            onClick={() => picker.current?.click()}
          >
            {uploading ? <Loader2 className="motion-safe:animate-spin" /> : <Paperclip />}
          </Button>
          <Button
            size="sm"
            variant={autoApprove ? "outline" : "ghost"}
            className={cn(
              "gap-1 px-2",
              autoApprove && "border-warning/50 bg-warning/10 text-warning hover:bg-warning/15",
            )}
            aria-label="免审"
            aria-pressed={autoApprove}
            title={
              autoApprove
                ? "免审已开启：高危命令审批将自动允许执行，点击关闭（仅当前应用运行期间有效）"
                : "开启免审：自动允许高危命令审批，开启时立即放行当前待审批项（仅当前应用运行期间有效）"
            }
            onClick={() => setKernelAutoApprove(threadId, !autoApprove)}
          >
            {autoApprove ? <ShieldCheck aria-hidden /> : <Shield aria-hidden />}
            <span>免审</span>
          </Button>
        </>
      }
    >
      <PendingInputs threadId={threadId} />
      {images.length > 0 && (
        <div className="chat-scroll flex gap-2 overflow-x-auto p-1">
          {images.map((id) => (
            <div
              className="relative size-16 shrink-0 overflow-hidden rounded-md border border-border-subtle"
              key={id}
            >
              <MarkdownImage src={`chat-image://${id}`} alt="待发送图片" variant="thumb" fill />
              <Button
                size="icon-sm"
                variant="secondary"
                className="absolute right-0 top-0"
                aria-label="移除图片"
                onClick={() =>
                  editDraft(threadId, (draft) => ({
                    ...draft,
                    images: draft.images.filter((image) => image !== id),
                  }))
                }
              >
                <X />
              </Button>
            </div>
          ))}
        </div>
      )}
    </MessageComposer>
  );
}
