import { useRef } from "react";
import { Eye, LayoutList, Loader2, PanelRightClose, Plus } from "lucide-react";
import { MessageComposer } from "../../chat/MessageComposer";
import { useConversationModel } from "../../chat/model-selector";
import { KernelMessageList } from "../../kernel-chat/KernelMessageList";
import { Button } from "../../ui/button";
import { formatAttachmentHint } from "./attachment-context";
import type { useArchitectureChat } from "./useArchitectureChat";

const EMPTY = {
  title: "一起读懂这张图",
  copy: "附上画板截图或结构快照，让助手分析调用关系、风险和改进方案。",
  prompts: ["梳理各组件之间的数据流", "找出单点故障和潜在瓶颈", "给出分层和拆分建议"],
};

const ATTACHMENTS = [
  { key: "attachScreenshot", label: "截图", Icon: Eye },
  { key: "attachSnapshot", label: "结构快照", Icon: LayoutList },
] as const;

export function ArchitectureChatPanel({
  chat,
  canvasShapeCount,
  onCollapse,
}: {
  chat: ReturnType<typeof useArchitectureChat>;
  canvasShapeCount: number;
  onCollapse: () => void;
}) {
  const { prefs, running, busy, input, setInput } = chat;
  const model = useConversationModel("vision");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const hint = formatAttachmentHint({ ...prefs, shapeCount: canvasShapeCount });
  return (
    <>
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-1 border-b border-border-subtle px-3 py-1.5">
        <h2 className="grow text-sm font-semibold">架构助手</h2>
        <Button
          variant="ghost"
          size="icon"
          onClick={chat.newConversation}
          disabled={running || busy || !prefs.sessionId}
          title="新建对话"
          aria-label="新建架构助手对话"
        >
          <Plus />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={onCollapse}
          title="收起架构助手"
          aria-label="收起架构助手"
        >
          <PanelRightClose />
        </Button>
      </header>
      <KernelMessageList
        threadId={prefs.sessionId}
        onPickPrompt={(prompt) => {
          if (busy) return;
          setInput(input ? input + "\n" + prompt : prompt);
          inputRef.current?.focus();
        }}
        emptyState={EMPTY}
        modelLibraryId={model.activeEntryId}
      />
      <MessageComposer
        threadId={prefs.sessionId}
        model={model}
        running={running}
        input={{
          ref: inputRef,
          value: input,
          onChange: (event) => setInput(event.target.value),
          readOnly: busy,
          placeholder: "向助手提问，Shift + Enter 换行",
        }}
        onSubmit={() => chat.send(input.trim(), model.activeEntryId)}
        canSubmit={!!input.trim() && !busy}
      >
        {chat.error && (
          <p
            role="alert"
            className="chat-scroll max-h-24 overflow-auto break-words p-2 text-xs text-destructive"
          >
            {chat.error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="随消息附加">
          {ATTACHMENTS.map(({ key, label, Icon }) => (
            <Button
              key={key}
              variant={prefs[key] ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={prefs[key]}
              disabled={busy}
              onClick={() => chat.updatePrefs({ [key]: !prefs[key] })}
              className="gap-1.5 aria-pressed:bg-primary-subtle aria-pressed:text-primary"
            >
              <Icon />
              {label}
            </Button>
          ))}
          {busy && (
            <Loader2
              role="status"
              aria-label="正在处理"
              className="size-icon-sm motion-safe:animate-spin"
            />
          )}
        </div>
        {hint && (
          <p role="status" className="px-2 pt-1 text-2xs leading-4 text-muted-foreground">
            {hint}
          </p>
        )}
      </MessageComposer>
    </>
  );
}
