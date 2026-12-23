import { memo, useState } from "react";
import { Check, Copy } from "lucide-react";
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
 * 正文草稿/结论渲染：流式期间与定稿后统一走 Streamdown `MarkdownRenderer`
 * （`streaming` 仅控制节流、光标与动画），避免流式阶段退化为无样式纯文本、
 * 定稿时整棵 DOM 替换导致闪烁。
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
    <div className={cn("relative min-w-0 text-foreground", className)}>
      {showAvatar && (
        <ChatAvatar role="assistant" active={block.streaming} className="absolute left-0 top-0.5" />
      )}
      <div className={cn("min-w-0", showAvatar && "pl-10")}>
        {block.subagentId && (
          <div
            className="mb-1 truncate text-[11px] font-medium text-muted-foreground"
            title={block.subagentId}
          >
            子智能体 · {block.subagentId}
          </div>
        )}
        <MarkdownRenderer
          content={block.text}
          streaming={block.streaming}
          messageId={block.itemId ?? block.id}
          onRunPython={onRunPython}
          pythonRunRecords={pythonRunRecords}
        />
        <div className="mt-1 flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground"
            aria-label={copied ? "已复制回复" : "复制回复"}
            onClick={handleCopy}
          >
            {copied ? (
              <Check className="size-3 text-success" aria-hidden="true" />
            ) : (
              <Copy className="size-3" aria-hidden="true" />
            )}
            {copied ? "已复制" : "复制"}
          </Button>
        </div>
      </div>
    </div>
  );
});
