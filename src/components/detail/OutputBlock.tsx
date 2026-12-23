import { cn } from "../../lib/cn";

export interface OutputBlockProps {
  text: string;
  emptyHint?: string;
  maxChars?: number;
  tone?: "default" | "error";
  className?: string;
}

export function OutputBlock({
  text,
  emptyHint = "暂无内容",
  maxChars,
  tone = "default",
  className,
}: OutputBlockProps) {
  if (!text || !text.trim()) {
    return (
      <div
        className={cn(
          "rounded-lg border border-dashed border-border-subtle bg-muted/30 px-3 py-4 text-center text-xs text-muted-foreground",
          className,
        )}
      >
        {emptyHint}
      </div>
    );
  }
  const display = maxChars != null && text.length > maxChars ? text.slice(-maxChars) : text;
  const omitted = text.length - display.length;
  return (
    <pre
      className={cn(
        "chat-scroll m-0 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border px-3 py-2.5 font-mono text-xs leading-relaxed",
        tone === "error"
          ? "border-destructive/30 bg-destructive/5 text-destructive"
          : "border-border-subtle bg-muted/45 text-foreground",
        className,
      )}
    >
      {omitted > 0 ? `…（前 ${omitted.toLocaleString()} 字符已省略）\n` : ""}
      {display}
    </pre>
  );
}
