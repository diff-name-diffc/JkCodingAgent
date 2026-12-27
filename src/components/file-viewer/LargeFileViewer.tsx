import { memo, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery } from "@tanstack/react-query";
import { readCodeTypography } from "../../lib/design-tokens";
import { toast } from "../Toast";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/empty-state";

const PAGE_SIZE = 128;

interface RopeMeta {
  sessionId: string;
  lineCount: number;
  sizeBytes: number;
}

function closeFile(sessionId: string) {
  void invoke<void>("rope_close", { sessionId }).catch((error) =>
    toast.error("释放文件查看会话失败：" + String(error)),
  );
}

export function LargeFileViewer({
  active,
  filePath,
  projectPath,
}: {
  active: boolean;
  filePath: string;
  projectPath: string;
}) {
  const [session, setSession] = useState<RopeMeta | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let closed = false;
    let handle: string | undefined;
    setSession(null);
    setError("");
    const frame = requestAnimationFrame(() => {
      void invoke<RopeMeta>("rope_open", { path: filePath, projectPath }).then(
        (meta) => {
          if (closed) return closeFile(meta.sessionId);
          handle = meta.sessionId;
          setSession(meta);
        },
        (reason) => {
          if (!closed) setError(String(reason));
        },
      );
    });
    return () => {
      cancelAnimationFrame(frame);
      closed = true;
      if (handle) closeFile(handle);
    };
  }, [attempt, filePath, projectPath]);

  if (error)
    return (
      <EmptyState
        title="无法预览大文件"
        description={error}
        action={<Button onClick={() => setAttempt((n) => n + 1)}>重试</Button>}
      />
    );
  if (!session)
    return (
      <p className="p-4 text-sm text-muted-foreground" role="status">
        正在打开大文件…
      </p>
    );
  return <Viewport session={session} active={active} />;
}

function Viewport({ session, active }: { session: RopeMeta; active: boolean }) {
  const { sessionId, lineCount, sizeBytes } = session;
  const scroll = useRef<HTMLDivElement>(null);
  const [{ lineHeight, space }] = useState(() => readCodeTypography("sm"));
  const pages = useVirtualizer({
    count: Math.ceil(lineCount / PAGE_SIZE),
    getScrollElement: () => scroll.current,
    estimateSize: (i) => Math.min(PAGE_SIZE, lineCount - i * PAGE_SIZE) * lineHeight,
    overscan: 1,
  });
  const gutter = Math.max(String(lineCount).length * 2 + 4, 12) * space;
  return (
    <>
      <header className="flex h-control-md shrink-0 items-center gap-2.5 border-b border-border-subtle bg-muted/35 px-3 text-xs tabular-nums text-muted-foreground">
        <Badge variant="outline">只读</Badge>
        <span>{(sizeBytes / 1024 / 1024).toFixed(1)} MB</span>
        <span>{lineCount.toLocaleString()} 行</span>
      </header>
      <div
        ref={scroll}
        tabIndex={0}
        aria-label="文件内容"
        className="chat-scroll relative min-h-0 flex-1 overflow-auto bg-background font-mono text-sm"
      >
        <div
          className="relative w-full"
          style={{ height: pages.getTotalSize(), lineHeight: `${lineHeight}px` }}
        >
          {pages.getVirtualItems().map((page) => (
            <LinePage
              key={page.index}
              sessionId={sessionId}
              start={page.index * PAGE_SIZE}
              top={page.start}
              gutter={gutter}
              active={active}
            />
          ))}
        </div>
      </div>
    </>
  );
}

// 离开视口和预读区后释放整页，避免连续滚动把完整文件重新缓存到 WebView。
const LinePage = memo(function LinePage({
  sessionId,
  start,
  top,
  gutter,
  active,
}: {
  sessionId: string;
  start: number;
  top: number;
  gutter: number;
  active: boolean;
}) {
  const lines = useQuery({
    queryKey: ["file-lines", sessionId, start],
    queryFn: () =>
      invoke<string[]>("rope_read_lines", { sessionId, startLine: start, maxLines: PAGE_SIZE }),
    enabled: active,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  return (
    <div className="absolute left-0 top-0 min-w-full" style={{ transform: `translateY(${top}px)` }}>
      {lines.error ? (
        <div
          className="flex flex-wrap items-center gap-2 p-2 text-xs text-destructive"
          role="alert"
        >
          {String(lines.error)}
          <Button variant="outline" size="sm" onClick={() => void lines.refetch()}>
            重试
          </Button>
        </div>
      ) : lines.data ? (
        lines.data.map((text, offset) => (
          <div key={offset} className="flex w-max min-w-full hover:bg-muted/50">
            <span
              className="shrink-0 select-none pr-3 text-right text-xs text-muted-foreground"
              style={{ width: gutter, lineHeight: "inherit" }}
            >
              {start + offset + 1}
            </span>
            <span data-line={start + offset} className="whitespace-pre px-2">
              {text}
            </span>
          </div>
        ))
      ) : (
        <span className="px-3 text-muted-foreground" role="status">
          正在读取…
        </span>
      )}
    </div>
  );
});
