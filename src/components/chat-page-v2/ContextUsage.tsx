import { useState } from "react";
import { Gauge, Loader2, Minimize2 } from "lucide-react";
import { refreshKernelContextReport, useKernelThreadStore } from "../../kernel/thread-store";
import { toast } from "../Toast";
import { Button } from "../ui/button";

function formatTokenAxis(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(Math.round(tokens));
}

interface ContextUsageProps {
  threadId: string;
  running: boolean;
  onCompact: () => Promise<void>;
}

export function ContextUsage({ threadId, running, onCompact }: ContextUsageProps) {
  const report = useKernelThreadStore((s) => s.contextReports[threadId]);
  const paged = useKernelThreadStore((s) => s.threads[threadId]?.hasPagedHistory);
  const [loading, setLoading] = useState(false);
  // GetContextReport 会回放全部上下文。长线程只在用户主动查询时计算。
  if (!paged && !report?.activeContextTokens) return null;

  const query = async () => {
    setLoading(true);
    try {
      await refreshKernelContextReport(threadId);
    } catch (error) {
      toast.error(`查询上下文用量失败：${String(error)}`);
    } finally {
      setLoading(false);
    }
  };

  const used = report?.activeContextTokens ?? 0;
  const cap = report?.contextWindowTokens ?? 0;
  const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {!report ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={loading}
          onClick={() => void query()}
          className="text-2xs font-normal text-muted-foreground"
        >
          {loading ? (
            <Loader2 aria-hidden className="motion-safe:animate-spin" />
          ) : (
            <Gauge aria-hidden />
          )}
          {loading ? "正在计算…" : "查看上下文用量"}
        </Button>
      ) : (
        <>
          <span
            className="inline-flex min-w-0 items-center gap-1.5 truncate tabular-nums text-muted-foreground"
            title={`当前上下文 ${used.toLocaleString()} tokens${cap > 0 ? ` / ${cap.toLocaleString()}` : ""}`}
          >
            <Gauge className="size-3 shrink-0" aria-hidden="true" />
            <span>
              上下文 {formatTokenAxis(used)}
              {cap > 0 ? ` / ${formatTokenAxis(cap)} (${pct}%)` : ""}
            </span>
          </span>
          {pct !== null && (
            <span
              className="hidden h-1 w-12 shrink-0 overflow-hidden rounded-full bg-muted @sm:block"
              role="progressbar"
              aria-label="上下文占用比例"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
            >
              <span
                className={`block h-full rounded-full ${pct >= 85 ? "bg-destructive" : pct >= 70 ? "bg-warning" : "bg-primary"}`}
                style={{ width: `${pct}%` }}
              />
            </span>
          )}
        </>
      )}
      {!running && (
        <Button
          variant="ghost"
          size="xs"
          className="text-2xs font-normal text-muted-foreground"
          onClick={() => void onCompact()}
          title="压缩上下文"
        >
          <Minimize2 aria-hidden />
          压缩
        </Button>
      )}
    </div>
  );
}
