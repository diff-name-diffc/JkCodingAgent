import { useMemo, useState } from "react";
import { readCodeTypography } from "../../lib/design-tokens";
import { Badge } from "../ui/badge";
import { LargeFileVirtualLine } from "./LargeFileVirtualLine";
import type { FileMeta } from "./large-file-types";
import { useLargeFileViewport } from "./useLargeFileViewport";

interface LargeFileViewerProps {
  active: boolean;
  sessionId: string;
  filePath: string;
  projectPath: string;
  meta: FileMeta;
}

/** 大文件（≥2MB）只读虚拟滚动查看器，行文本经 rope 会话分块拉取。 */
export function LargeFileViewer({
  active,
  sessionId,
  filePath,
  projectPath,
  meta,
}: LargeFileViewerProps) {
  const [{ lineHeight, space }] = useState(() => readCodeTypography("sm"));
  const viewport = useLargeFileViewport({
    active,
    sessionId,
    filePath,
    projectPath,
    initialLineCount: meta.lineCount,
    lineHeight,
  });

  const gutterWidth = Math.max(String(viewport.totalLines).length * 2 + 4, 12) * space;
  const sizeLabel = useMemo(
    () =>
      meta.sizeBytes >= 1024 * 1024
        ? `${(meta.sizeBytes / 1024 / 1024).toFixed(1)} MB`
        : `${(meta.sizeBytes / 1024).toFixed(1)} KB`,
    [meta.sizeBytes],
  );

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-background">
      <div className="flex h-control-md shrink-0 items-center gap-2.5 border-b border-border-subtle bg-muted/35 px-3 text-2xs text-muted-foreground">
        <Badge variant="outline" className="px-1.5 text-2xs">
          只读
        </Badge>
        <span className="tabular-nums">{sizeLabel}</span>
        <span>·</span>
        <span className="tabular-nums">{viewport.totalLines.toLocaleString()} 行</span>
      </div>

      <div
        ref={viewport.containerRef}
        onScroll={viewport.handleScroll}
        tabIndex={-1}
        className="chat-scroll relative min-h-0 flex-1 overflow-auto bg-background font-mono text-sm text-foreground"
        style={{ lineHeight: `${lineHeight}px` }}
      >
        <div className="relative w-full" style={{ height: viewport.totalLines * lineHeight }}>
          {viewport.renderedLines.map(({ idx, text }) => (
            <LargeFileVirtualLine
              key={idx}
              idx={idx}
              text={text}
              gutterWidth={gutterWidth}
              lineHeight={lineHeight}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
