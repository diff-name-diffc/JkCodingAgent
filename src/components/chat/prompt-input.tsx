import * as React from "react";
import { ArrowUp, Loader2, Paperclip, ShieldCheck, ShieldOff, Square, X } from "lucide-react";
import type { ImageSegment, ModelLibraryEntry } from "../../types";
import { cn } from "../../lib/cn";
import { isImeComposing } from "../../lib/keyboard-bindings";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { MarkdownImage } from "../markdown/MarkdownImage";
import { ModelSelector } from "./model-selector";
import { clipboardFiles, dispatchAttachmentFiles } from "./file-attachments";

/**
 * Composer mode mirrors the existing send/stop pipeline contract.
 */
export type ComposerMode = "send" | "stop";

export interface PromptInputProps {
  value: string;
  onValueChange: (value: string) => void;
  mode: ComposerMode;
  onSend: () => void;
  onStop: () => void;
  /** 停止请求进行中（UI-11）：停止按钮进入不可重入的 loading 态。 */
  stopping?: boolean;
  /** Images already saved to chat-images and staged for the next send. */
  attachments?: ImageSegment[];
  /** Receive image Files from paste / file picker; parent persists them. */
  onAttachImages?: (files: File[]) => void;
  /** 提供时回形针可选任意文件：非图片文件交父级拷贝到会话临时目录；
   * 缺省时选择器仍只收图片（accept=image/*）。 */
  onAttachFiles?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
  models?: ModelLibraryEntry[];
  activeEntryId?: string;
  activeLabel?: string;
  onSelectModel?: (entryId: string) => void;
  /** 模型下拉菜单标题（普通聊天「聊天模型」/ 项目「项目模型」）。 */
  modelMenuLabel?: string;
  /** 无可用模型时的深链（UI-25）：打开设置「模型服务」页，取代装饰性禁用按钮。 */
  onConfigureModel: () => void;
  placeholder?: string;
  disabled?: boolean;
  editing?: boolean;
  onCancelEdit?: () => void;
  /** 是否开启当前会话的内核高危命令审批免审（自动放行 `approval` 弹窗）。 */
  autoApprove?: boolean;
  onToggleAutoApprove?: () => void;
  /** 输入框下方底部行左侧插槽（会话统计条）；缺省时底部行仅右侧快捷键提示。 */
  statsBar?: React.ReactNode;
  className?: string;
}

const LINE_HEIGHT = 24;
const MAX_ROWS = 8;
const MAX_HEIGHT = LINE_HEIGHT * MAX_ROWS + 12;

/**
 * Bottom-anchored prompt input for the refactored chat surface.
 *
 * Keyboard:
 *   Enter        → send
 *   Shift+Enter  → newline
 *   IME composition is respected.
 *
 * Images can be staged by pasting from the clipboard or via the paperclip
 * picker; staged images render as a thumbnail strip above the editor.
 * With `onAttachFiles` the picker also accepts non-image files, which the
 * parent copies into the session's temporary directory.
 */
export function PromptInput({
  value,
  onValueChange,
  mode,
  onSend,
  onStop,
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
  disabled,
  editing = false,
  onCancelEdit,
  autoApprove = false,
  onToggleAutoApprove,
  statsBar,
  className,
}: PromptInputProps) {
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  // Auto-grow the textarea up to MAX_HEIGHT.
  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [value]);

  const hasContent = value.trim().length > 0 || attachments.length > 0;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeComposing(e) || e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();

    if (mode === "stop") return;
    if (mode === "send" && hasContent) {
      onSend();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = clipboardFiles(e.clipboardData);
    if (files.length === 0) return; // plain-text paste keeps default behavior
    // 未启用文件上传时，非图片剪贴板内容（可能是富文本伪装的 file 项）不拦截。
    const hasConsumable =
      files.some((file) => file.type.startsWith("image/")) || Boolean(onAttachFiles);
    if (!hasConsumable) return;
    e.preventDefault();
    dispatchAttachmentFiles(files, { onAttachImages, onAttachFiles });
  };

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ""; // allow picking the same file again
    if (files.length > 0) dispatchAttachmentFiles(files, { onAttachImages, onAttachFiles });
  };

  const canSend = mode === "send" && hasContent && !disabled;

  return (
    <div className={cn("ai-chat-column ai-chat-composer", className)}>
      <div className="ai-prompt-terminal p-3">
        {editing && (
          <div className="ai-prompt-editing">
            <span>正在编辑消息</span>
            <button type="button" onClick={onCancelEdit} aria-label="取消编辑">
              <X className="h-3.5 w-3.5" />
              取消
            </button>
          </div>
        )}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-2 pb-1 pt-1">
            {attachments.map((image) => (
              <div
                key={image.id}
                className="group relative h-16 w-16 overflow-hidden rounded-md border border-border"
              >
                <div className="chat-attachment-preview h-full w-full">
                  <MarkdownImage
                    src={`chat-image://${image.imageId}`}
                    alt={image.alt || "附件图片"}
                  />
                </div>
                <button
                  type="button"
                  aria-label="移除图片"
                  onClick={() => onRemoveAttachment?.(image.id)}
                  className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="ai-prompt-editor">
          <Textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onValueChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={placeholder}
            disabled={disabled}
            rows={1}
            aria-label="消息输入框"
            className="ai-prompt-textarea min-h-11 resize-none border-0 bg-transparent px-2 py-2 text-[15px] leading-6 shadow-none focus-visible:ring-0"
          />
        </div>

        <div className="ai-prompt-toolbar flex min-w-0 flex-wrap items-center gap-1 px-1 pt-1">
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
                className="ai-attachment-button"
                aria-label={onAttachFiles ? "添加图片或上传文件" : "添加图片"}
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                <Paperclip className="h-4 w-4" />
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
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={autoApprove}
                  aria-label={autoApprove ? "关闭免审" : "开启免审"}
                  onClick={onToggleAutoApprove}
                  className={cn(
                    "h-7 gap-1 rounded-full px-2 text-xs font-normal",
                    autoApprove
                      ? "border border-amber-500/40 bg-amber-500/10 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {autoApprove ? (
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                  ) : (
                    <ShieldOff className="h-3.5 w-3.5" aria-hidden />
                  )}
                  <span>免审</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {autoApprove
                  ? "已开启免审：自动放行本会话的高危命令审批（仅 approval，不影响澄清提问）"
                  : "免审已关闭：高危命令需手动确认后执行（点击开启本会话免审）"}
              </TooltipContent>
            </Tooltip>
          )}
          <div className="flex-1" />

          {mode === "stop" ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="destructive"
                  size="icon"
                  className="ai-composer-action is-stop"
                  aria-label={stopping ? "正在停止" : "停止生成"}
                  disabled={stopping}
                  onClick={onStop}
                >
                  {stopping ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Square className="h-4 w-4" fill="currentColor" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{stopping ? "正在停止…" : "停止生成"}</TooltipContent>
            </Tooltip>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  className="ai-composer-action is-send"
                  aria-label="发送消息"
                  disabled={!canSend}
                  onClick={onSend}
                >
                  {disabled ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowUp className="h-4 w-4" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>发送 (Enter)</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>
      <div className="ai-composer-footer">
        {statsBar}
        <span className="ai-composer-hint" aria-hidden="true">
          <kbd className="ai-composer-kbd">Enter</kbd>
          发送
          <span className="ai-composer-hint-dot" />
          <kbd className="ai-composer-kbd">⇧ Enter</kbd>
          换行
          <span className="ai-composer-hint-dot" />
          可粘贴截图
        </span>
      </div>
    </div>
  );
}
