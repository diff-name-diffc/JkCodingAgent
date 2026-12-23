import * as React from "react";
import {
  ArrowUp,
  Loader2,
  Paperclip,
  SendHorizonal,
  ShieldCheck,
  ShieldOff,
  Square,
  X,
} from "lucide-react";
import type { ImageSegment, ModelLibraryEntry } from "../../types";
import { cn } from "../../lib/cn";
import { isImeComposing } from "../../lib/keyboard-bindings";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { MarkdownImage } from "../markdown/MarkdownImage";
import { ModelSelector } from "./model-selector";
import { clipboardFiles, dispatchAttachmentFiles } from "./file-attachments";

export type ComposerMode = "send" | "stop";

export interface PromptInputProps {
  value: string;
  onValueChange: (value: string) => void;
  mode: ComposerMode;
  onSend: () => void;
  onStop: () => void;
  onSteer?: () => void;
  stopping?: boolean;
  attachments?: ImageSegment[];
  onAttachImages?: (files: File[]) => void;
  onAttachFiles?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
  models?: ModelLibraryEntry[];
  activeEntryId?: string;
  activeLabel?: string;
  onSelectModel?: (entryId: string) => void;
  modelMenuLabel?: string;
  onConfigureModel: () => void;
  placeholder?: string;
  disabled?: boolean;
  autoApprove?: boolean;
  onToggleAutoApprove?: () => void;
  statsBar?: React.ReactNode;
  className?: string;
}

const MAX_TEXTAREA_HEIGHT = 204;

export function PromptInput({
  value,
  onValueChange,
  mode,
  onSend,
  onStop,
  onSteer,
  stopping = false,
  attachments = [],
  onAttachImages,
  onAttachFiles,
  onRemoveAttachment,
  models,
  activeEntryId,
  activeLabel,
  onSelectModel,
  modelMenuLabel,
  onConfigureModel,
  placeholder = "输入消息…",
  disabled = false,
  autoApprove = false,
  onToggleAutoApprove,
  statsBar,
  className,
}: PromptInputProps) {
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const textareaId = React.useId();

  // Progressive enhancement: field-sizing handles sizing natively where supported.
  // WKWebView versions without it use a feature-detected fallback.
  React.useEffect(() => {
    if (typeof CSS !== "undefined" && CSS.supports("field-sizing", "content")) return;
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }, [value]);

  const hasContent = value.trim().length > 0 || attachments.length > 0;
  const canSend = mode === "send" && hasContent && !disabled;
  const canSteer = mode === "stop" && Boolean(onSteer) && value.trim().length > 0 && !disabled;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();
    if (isImeComposing(e)) return;
    if (mode === "send" && canSend) onSend();
    else if (mode === "stop" && canSteer && onSteer) onSteer();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (canSend) onSend();
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = clipboardFiles(e.clipboardData);
    if (files.length === 0) return;
    const hasConsumable =
      files.some((file) => file.type.startsWith("image/")) || Boolean(onAttachFiles);
    if (!hasConsumable) return;
    e.preventDefault();
    dispatchAttachmentFiles(files, { onAttachImages, onAttachFiles });
  };

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length > 0) dispatchAttachmentFiles(files, { onAttachImages, onAttachFiles });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className={cn("@container mx-auto w-full max-w-[880px]", className)}
    >
      <div
        className={cn(
          "rounded-2xl border border-border bg-card px-3 pb-2 pt-2.5 shadow-sm transition-colors",
          "focus-within:border-primary focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring",
          disabled && "opacity-80",
        )}
      >
        {attachments.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-2 p-0" role="list" aria-label="待发送图片">
            {attachments.map((image) => (
              <li
                key={image.id}
                className="group relative size-16 overflow-hidden rounded-lg border border-border-subtle bg-muted"
              >
                <MarkdownImage
                  src={`chat-image://${image.imageId}`}
                  alt={image.alt || "附件图片"}
                  variant="thumb"
                  fill
                />
                <button
                  type="button"
                  aria-label="移除图片"
                  onClick={() => onRemoveAttachment?.(image.id)}
                  className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-md border border-border-subtle bg-card/95 text-foreground shadow-xs transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <label htmlFor={textareaId} className="sr-only">
          消息输入框
        </label>
        <Textarea
          id={textareaId}
          data-prompt-input="true"
          ref={textareaRef}
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={placeholder}
          disabled={disabled}
          rows={1}
          className="min-h-11 max-h-[204px] w-full resize-none overflow-y-auto rounded-none border-0 bg-transparent px-1 py-1.5 text-[15px] leading-6 text-foreground shadow-none [field-sizing:content] focus-visible:outline-none"
        />

        <div className="flex min-w-0 flex-wrap items-center gap-1 pt-1">
          <input
            ref={fileInputRef}
            type="file"
            accept={onAttachFiles ? undefined : "image/*"}
            multiple
            hidden
            onChange={handleFilePicked}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 rounded-md text-muted-foreground hover:text-foreground"
                aria-label={onAttachFiles ? "添加图片或上传文件" : "添加图片"}
                onClick={() => fileInputRef.current?.click()}
                disabled={disabled || (!onAttachImages && !onAttachFiles)}
              >
                <Paperclip className="size-4" aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {onAttachFiles
                ? "添加图片或上传文件到会话临时目录（也可直接粘贴截图）"
                : "添加图片（也可直接粘贴截图）"}
            </TooltipContent>
          </Tooltip>

          {models && onSelectModel && (
            <ModelSelector
              models={models}
              activeEntryId={activeEntryId}
              activeLabel={activeLabel}
              onSelect={onSelectModel}
              menuLabel={modelMenuLabel}
              onConfigureModel={onConfigureModel}
            />
          )}

          {onToggleAutoApprove && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-pressed={autoApprove}
                  aria-label={autoApprove ? "关闭免审" : "开启免审"}
                  onClick={onToggleAutoApprove}
                  disabled={disabled}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50",
                    autoApprove
                      ? "bg-warning/10 font-medium text-warning hover:bg-warning/15"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {autoApprove ? (
                    <ShieldCheck className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ShieldOff className="size-3.5" aria-hidden="true" />
                  )}
                  <span>免审</span>
                </button>
              </TooltipTrigger>
              <TooltipContent>
                {autoApprove
                  ? "已开启免审：自动放行本会话的高危命令审批（不影响澄清提问）"
                  : "免审已关闭：高危命令需手动确认后执行（点击开启本会话免审）"}
              </TooltipContent>
            </Tooltip>
          )}

          <div className="min-w-2 flex-1" />

          {mode === "stop" ? (
            <div className="flex items-center gap-1.5">
              {onSteer && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 rounded-full px-3"
                  disabled={!canSteer}
                  onClick={onSteer}
                  title="将当前输入作为纠偏注入正在运行的回合"
                >
                  <SendHorizonal className="size-3.5" aria-hidden="true" />
                  <span>纠偏</span>
                </Button>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="destructive"
                    size="icon"
                    className="size-8 rounded-full"
                    aria-label={stopping ? "正在停止" : "停止生成"}
                    disabled={stopping}
                    onClick={onStop}
                  >
                    {stopping ? (
                      <Loader2
                        className="size-4 animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                    ) : (
                      <Square className="size-3" fill="currentColor" aria-hidden="true" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{stopping ? "正在停止…" : "停止生成"}</TooltipContent>
              </Tooltip>
            </div>
          ) : (
            <Button
              type="submit"
              size="icon"
              className="size-8 rounded-full"
              aria-label="发送消息"
              disabled={!canSend}
              title="发送（Enter）"
            >
              <ArrowUp className="size-4" strokeWidth={2.2} aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      <div className="mt-1.5 flex min-w-0 items-center justify-between gap-3 px-1 text-[11px] leading-4 text-muted-foreground">
        <div className="min-w-0 flex-1">{statsBar}</div>
        <div className="hidden shrink-0 items-center gap-2 @md:flex" aria-hidden="true">
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border-subtle bg-muted px-1 font-sans text-[10px] leading-4 text-muted-foreground">
              Enter
            </kbd>
            {mode === "stop" ? "发送纠偏" : "发送"}
          </span>
          <span>·</span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border-subtle bg-muted px-1 font-sans text-[10px] leading-4 text-muted-foreground">
              Shift + Enter
            </kbd>
            换行
          </span>
        </div>
      </div>
    </form>
  );
}
