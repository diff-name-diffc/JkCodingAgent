import { memo } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { useState } from "react";
import type { PythonCodeRunRecord } from "../../types";
import type { AgentBlock } from "../../kernel/chat-types";
import { cn } from "../../lib/cn";
import { ChatAvatar } from "../chat/chat-avatar";
import { MarkdownRenderer } from "../chat/markdown-renderer";
import { Button } from "../ui/button";

export interface KernelDraftMessageProps {
  block: AgentBlock;
  showAvatar?: boolean;
  pythonRunRecords?: Record<string, PythonCodeRunRecord>;
  onRunPython?: (target: {
    messageId: string;
    codeBlockIndex: number;
    code: string;
    codeHash: string;
  }) => void;
  className?: string;
}

/**
 * 草稿块消息渲染（严格遵循 `grpc-multi-client.md` §5.1）：
 * - `streaming === true`（草稿期）：仅渲染纯文本 `pre-wrap` + 流式光标，不触发 Markdown/Shiki/Mermaid 重解析；
 * - `streaming === false`（落盘定稿）：升级为完整 `MarkdownRenderer`，保留代码复制与 Python 执行按钮。
 */
export const KernelDraftMessage = memo(function KernelDraftMessage({
  block,
  showAvatar = true,
  pythonRunRecords,
  onRunPython,
  className,
}: KernelDraftMessageProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard.writeText(block.text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className={cn("ai-assistant-message group relative", className)}>
      {showAvatar && (
        <ChatAvatar role="assistant" active={block.streaming} className="absolute left-6 top-0.5" />
      )}
      <div className={cn("min-w-0", showAvatar && "pl-[60px]")}>
        {block.subagentId && (
          <div className="mb-1 text-[11px] font-medium text-muted-foreground">
            子智能体 · {block.subagentId}
          </div>
        )}
        {block.streaming ? (
          <div className="space-y-1">
            <pre className="m-0 whitespace-pre-wrap break-words font-sans text-[15px] leading-7 text-foreground">
              {block.text}
              <span
                aria-hidden="true"
                className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-primary align-middle motion-reduce:animate-none"
              />
            </pre>
            <div
              className="flex items-center gap-1.5 text-[11px] text-muted-foreground"
              role="status"
            >
              <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />
              <span>正在生成…</span>
            </div>
          </div>
        ) : (
          <>
            <MarkdownRenderer
              content={block.text}
              streaming={false}
              messageId={block.itemId ?? block.id}
              onRunPython={onRunPython}
              pythonRunRecords={pythonRunRecords}
            />
            <div className="mt-1 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                aria-label={copied ? "已复制" : "复制回复"}
                onClick={handleCopy}
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
});
