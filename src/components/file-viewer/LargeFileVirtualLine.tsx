import { memo } from "react";
import { LARGE_FILE_LINE_HEIGHT } from "./large-file-types";

interface LargeFileVirtualLineProps {
  idx: number;
  text: string;
  gutterWidth: number;
}

export const LargeFileVirtualLine = memo(function LargeFileVirtualLine({
  idx,
  text,
  gutterWidth,
}: LargeFileVirtualLineProps) {
  return (
    <div
      className="absolute left-0 right-0 flex items-stretch hover:bg-muted/50"
      style={{ top: idx * LARGE_FILE_LINE_HEIGHT, height: LARGE_FILE_LINE_HEIGHT }}
    >
      <span
        className="shrink-0 select-none pr-3 text-right text-xs text-muted-foreground [line-height:22px]"
        style={{ width: gutterWidth }}
      >
        {idx + 1}
      </span>
      <span
        data-line={idx}
        className="block h-full min-w-0 flex-1 overflow-hidden whitespace-pre pl-2 [line-height:22px]"
      >
        {text}
      </span>
    </div>
  );
});
