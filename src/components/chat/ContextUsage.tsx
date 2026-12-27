import { useState } from "react";
import { Gauge, Loader2, Minimize2, RefreshCw } from "lucide-react";
import { refreshKernelContextReport, useKernelThreadStore } from "../../kernel/thread-store";
import { toast } from "../Toast";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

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

  async function query() {
    setLoading(true);
    try {
      await refreshKernelContextReport(threadId);
    } catch (error) {
      toast.error(`查询上下文用量失败：${String(error)}`);
    } finally {
      setLoading(false);
    }
  }

  const used = report?.activeContextTokens ?? 0;
  const cap = report?.contextWindowTokens ?? 0;
  const pct = cap > 0 ? Math.round((used / cap) * 100) : null;
  const label = report
    ? `上下文 ${used.toLocaleString()}${cap > 0 ? " / " + cap.toLocaleString() : ""} tokens`
    : "上下文用量";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={label}
          title={label}
          className="gap-1 px-1.5 tabular-nums"
        >
          {loading ? <Loader2 className="motion-safe:animate-spin" /> : <Gauge />}
          {pct !== null && <span className="hidden @md:inline">{pct}%</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuItem disabled={loading} onSelect={() => void query()}>
          <RefreshCw />
          查询用量
        </DropdownMenuItem>
        <DropdownMenuItem disabled={running} onSelect={() => void onCompact()}>
          <Minimize2 />
          压缩上下文
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
