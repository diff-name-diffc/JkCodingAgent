import { memo } from "react";

interface LargeFileVirtualLineProps {
  idx: number;
  text: string;
  gutterWidth: number;
  lineHeight: number;
}

export const LargeFileVirtualLine = memo(function LargeFileVirtualLine({
  idx,
  text,
  gutterWidth,
  lineHeight,
}: LargeFileVirtualLineProps) {
  return (
    <div
      className="absolute left-0 right-0 flex items-center hover:bg-muted/50"
      style={{ top: idx * lineHeight, height: lineHeight }}
    >
      <span
        className="shrink-0 select-none pr-3 text-right text-xs text-muted-foreground"
        style={{ width: gutterWidth }}
      >
        {idx + 1}
      </span>
      <span data-line={idx} className="block min-w-0 flex-1 overflow-hidden whitespace-pre pl-2">
        {text}
      </span>
    </div>
  );
});
