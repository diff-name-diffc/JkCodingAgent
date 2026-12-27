import { useId, useState } from "react";
import { Bot, Eye, LayoutList, PanelRightClose, Plus, Send, Square } from "lucide-react";
import { cn } from "../../../lib/cn";
import { isModelNotConfiguredError } from "../../../lib/run-error-classify";
import { useUIStore } from "../../../stores/ui-store";
import { isImeComposing } from "../../../lib/keyboard-bindings";
import { useAhaSettingsStore } from "../../settings/use-aha-settings";
import {
  entriesForCategory,
  entryLabel,
  findEnabledEntryForConfig,
} from "../../settings/providers/model-library";
import { getPurposeBinding } from "../../settings/providers/provider-registry";
import { ModelSelector } from "../../chat/model-selector";
import { KernelMessageList } from "../../kernel-chat/KernelMessageList";
import { Button } from "../../ui/button";
import { Textarea } from "../../ui/textarea";
import { formatAttachmentHint } from "./attachment-context";
import type { UseArchitectureChatResult } from "./useArchitectureChat";

const ARCH_EMPTY_STATE = {
  title: "描述要绘制的架构",
  copy: "助手能理解当前画布 —— 可要求绘制、解释或改造架构图，改动会直接落到画布上。",
  prompts: [
    "绘制一个分层架构图：网关、核心服务、数据与消息队列",
    "解释当前画布里的架构，指出单点风险",
    "把画布中的同步调用改造成事件驱动",
    "评审当前架构的扩展性，给出改进建议",
  ],
};

function PerceptionToggle({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        active
          ? "border-primary-border bg-primary-soft font-medium text-primary"
          : "border-border-subtle bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
      onClick={onClick}
      title={`${label}（${active ? "已开启" : "已关闭"}）`}
      aria-pressed={active}
    >
      <span aria-hidden="true">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

export function ArchitectureChatPanel({
  chat,
  canvasShapeCount,
}: {
  chat: UseArchitectureChatResult;
  canvasShapeCount: number;
}) {
  const [input, setInput] = useState("");
  const inputId = useId();
  const settingsStore = useAhaSettingsStore();
  const settings = settingsStore.settings;

  const visionEntries = settings
    ? entriesForCategory(settings.modelLibrary, "vision", { enabledOnly: true })
    : [];
  const visionBinding = settings ? getPurposeBinding(settings, "vision") : null;
  const defaultEntry = settings
    ? findEnabledEntryForConfig(settings.modelLibrary, visionBinding)
    : undefined;
  const activeEntry =
    visionEntries.find((entry) => entry.id === chat.prefs.modelLibraryId) ??
    defaultEntry ??
    visionEntries[0];
  const activeEntryId = activeEntry?.id;

  const attachHint = formatAttachmentHint({
    attachScreenshot: chat.prefs.attachScreenshot,
    attachSnapshot: chat.prefs.attachSnapshot,
    shapeCount: canvasShapeCount,
  });

  const handleSend = () => {
    const text = input.trim();
    if (!text || chat.isRunning) return;
    setInput("");
    void chat.send(text, activeEntry?.id).then((sent) => {
      if (!sent) setInput(text);
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (isImeComposing(event)) return;
      event.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-background">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-sidebar px-3 py-2">
        <h2 className="m-0 inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Bot className="size-4 text-primary" strokeWidth={1.8} aria-hidden="true" />
          架构助手
        </h2>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
          <ModelSelector
            models={visionEntries}
            activeEntryId={activeEntryId}
            activeLabel={activeEntry ? entryLabel(activeEntry) : undefined}
            menuLabel="视觉模型"
            onSelect={(entryId) => chat.updatePrefs({ modelLibraryId: entryId })}
            onConfigureModel={() =>
              useUIStore
                .getState()
                .openAppSettings({ tab: "providers", providersCategory: "vision" })
            }
            className="max-w-40"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={chat.newConversation}
            disabled={chat.isRunning}
            title="新对话"
            aria-label="新建架构助手对话"
          >
            <Plus aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => chat.updatePrefs({ collapsed: true })}
            title="折叠面板"
            aria-label="折叠架构助手面板"
          >
            <PanelRightClose aria-hidden="true" />
          </Button>
        </div>
      </header>

      <div
        className="flex shrink-0 flex-wrap items-center gap-1.5 px-3 py-2"
        role="group"
        aria-label="画布上下文附件"
      >
        <PerceptionToggle
          icon={<Eye className="size-icon-xs" strokeWidth={2} />}
          label="附截图"
          active={chat.prefs.attachScreenshot}
          onClick={() => chat.updatePrefs({ attachScreenshot: !chat.prefs.attachScreenshot })}
        />
        <PerceptionToggle
          icon={<LayoutList className="size-icon-xs" strokeWidth={2} />}
          label="附快照"
          active={chat.prefs.attachSnapshot}
          onClick={() => chat.updatePrefs({ attachSnapshot: !chat.prefs.attachSnapshot })}
        />
      </div>

      {attachHint && (
        <p
          className="mx-3 mb-2 rounded-md bg-muted/60 px-2.5 py-1.5 text-2xs leading-4 text-muted-foreground"
          role="status"
        >
          {attachHint}
        </p>
      )}

      <KernelMessageList
        threadId={chat.sessionId}
        onPickPrompt={(prompt) => setInput(prompt)}
        emptyState={ARCH_EMPTY_STATE}
        modelLibraryId={activeEntry?.id}
        className="min-w-0 px-2"
      />

      {chat.sendError && (
        <div
          className="mx-3 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs leading-5 text-destructive"
          role="alert"
        >
          <span className="min-w-0 flex-1 break-words">{chat.sendError}</span>
          {isModelNotConfiguredError(chat.sendError) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 text-2xs"
              onClick={() =>
                useUIStore
                  .getState()
                  .openAppSettings({ tab: "providers", providersCategory: "vision" })
              }
            >
              配置模型
            </Button>
          )}
        </div>
      )}

      <form
        className="flex shrink-0 items-end gap-2 border-t border-border-subtle bg-card p-3"
        onSubmit={(event) => {
          event.preventDefault();
          handleSend();
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          架构绘制指令
        </label>
        <Textarea
          id={inputId}
          rows={2}
          value={input}
          placeholder="描述要绘制的架构图…（Enter 发送）"
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={handleKeyDown}
          className="min-h-14 max-h-32 resize-none text-xs leading-5"
        />
        {chat.isRunning ? (
          <Button
            type="button"
            variant="destructive"
            size="icon"
            className="size-9 shrink-0 rounded-lg"
            onClick={() => void chat.stop()}
            title="停止本轮"
            aria-label="停止本轮架构生成"
          >
            <Square className="size-3.5" fill="currentColor" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="submit"
            size="icon"
            className="size-9 shrink-0 rounded-lg"
            disabled={!input.trim()}
            title="发送（Enter）"
            aria-label="发送架构指令"
          >
            <Send className="size-3.5" aria-hidden="true" />
          </Button>
        )}
      </form>
    </div>
  );
}
