import { memo, useId } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { SshAuditRecord } from "../../../types";
import { cn } from "../../../lib/cn";
import { EmptyState } from "../../ui/empty-state";
import { Badge } from "../../ui/badge";
import { OutputBlock as SharedOutputBlock } from "../../detail/OutputBlock";

type Tone = "success" | "danger" | "warning";

export function SshAuditRecordList({
  records,
  expandedAudit,
  onExpandedAuditChange,
}: {
  records: SshAuditRecord[];
  expandedAudit: string | null;
  onExpandedAuditChange: (key: string | null) => void;
}) {
  if (records.length === 0) {
    return (
      <EmptyState
        className="rounded-lg border border-dashed border-border-subtle py-8"
        title="暂无审计记录"
        headingLevel="h4"
      />
    );
  }

  return (
    <ul className="space-y-2 p-0" role="list" aria-label="SSH 审计记录">
      {records.map((record, index) => {
        const auditKey = `${record.createdAt}-${index}`;
        return (
          <li key={auditKey}>
            <SshAuditRecordItem
              record={record}
              expanded={expandedAudit === auditKey}
              auditKey={auditKey}
              onExpandedAuditChange={onExpandedAuditChange}
            />
          </li>
        );
      })}
    </ul>
  );
}

const SshAuditRecordItem = memo(function SshAuditRecordItem({
  record,
  expanded,
  auditKey,
  onExpandedAuditChange,
}: {
  record: SshAuditRecord;
  expanded: boolean;
  auditKey: string;
  onExpandedAuditChange: (key: string | null) => void;
}) {
  const detailsId = useId();
  const { label, tone } = executionStatus(record);
  return (
    <div className="overflow-hidden rounded-lg border border-border-subtle bg-card">
      <button
        type="button"
        className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-ring"
        onClick={() => onExpandedAuditChange(expanded ? null : auditKey)}
        aria-expanded={expanded}
        aria-controls={detailsId}
      >
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
          )}
          <span className="break-all text-xs font-semibold text-foreground">{record.serverId}</span>
          <span className="truncate font-mono text-2xs text-muted-foreground">
            {record.sessionId}
          </span>
          {record.elevated ? <Badge variant="warning">sudo 提权</Badge> : null}
          <Badge variant={tone}>{label}</Badge>
        </span>
        <span className="text-2xs tabular-nums text-muted-foreground">{record.createdAt}</span>
      </button>

      <pre className="chat-scroll m-0 max-h-32 overflow-auto whitespace-pre-wrap break-all border-t border-border-subtle bg-muted/35 px-3 py-2 font-mono text-2xs leading-5 text-foreground">
        {record.command}
      </pre>
      {!expanded && (
        <div className="break-words px-3 py-1.5 text-2xs tabular-nums text-muted-foreground">
          {executionSummary(record)}
        </div>
      )}

      {expanded && (
        <div
          id={detailsId}
          className="grid min-w-0 grid-cols-1 gap-3 border-t border-border-subtle bg-muted/20 p-3"
        >
          <div
            className={cn(
              "space-y-1 rounded-lg border px-3 py-2 text-xs leading-5",
              tone === "success" && "border-success/30 bg-success/5 text-success",
              tone === "danger" && "border-destructive/30 bg-destructive/5 text-destructive",
              tone === "warning" && "border-warning/35 bg-warning/5 text-warning",
            )}
          >
            <p className="text-2xs font-semibold">执行结果</p>
            <p className="whitespace-pre-wrap break-words text-foreground-secondary">
              {executionSummary(record)}
              {record.promptHint || record.interactiveBlocked ? `\n${promptDetail(record)}` : null}
            </p>
          </div>
          <SharedOutputBlock text={record.stdout} emptyHint="无标准输出" maxChars={20_000} />
          <SharedOutputBlock
            text={record.stderr}
            emptyHint="无错误输出"
            tone="error"
            maxChars={20_000}
          />
        </div>
      )}
    </div>
  );
});

function executionStatus(record: SshAuditRecord): { label: string; tone: Tone } {
  if (record.interactiveBlocked) return { label: "提示符中止", tone: "warning" };
  if (record.error) return { label: "未完成", tone: "danger" };
  if (record.exitCode != null && record.exitCode !== 0)
    return { label: "退出异常", tone: "warning" };
  return { label: "已执行", tone: "success" };
}

function promptDetail(record: SshAuditRecord): string {
  if (record.interactiveBlocked) {
    const hint = record.promptHint ? `（判据：${record.promptHint}）` : "";
    return `输出停在交互提示符上${hint}。请先核实远端状态再决定是否重试。`;
  }
  return `结束时检测到疑似交互提示符（${record.promptHint}），持续时间不足 8 秒。可尝试使用交互终端。`;
}

function executionSummary(record: SshAuditRecord): string {
  const parts: string[] = [];
  if (record.interactiveBlocked) parts.push("远端进程可能仍在运行");
  if (record.exitCode != null) parts.push(`exit=${record.exitCode}`);
  if (record.durationMs != null) parts.push(`耗时 ${record.durationMs} ms`);
  if (record.truncated) parts.push("已截断");
  if (record.error) parts.push(record.error);
  return parts.join(" · ") || "终端操作已完成";
}
