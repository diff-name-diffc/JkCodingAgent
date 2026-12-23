import type React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { SshAuditRecord } from "../../../types";
import { cn } from "../../../lib/cn";
import { Badge } from "../../ui/badge";
import { OutputBlock as SharedOutputBlock } from "../../detail/OutputBlock";

type Tone = "success" | "danger" | "warning" | "muted";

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
      <div className="rounded-lg border border-dashed border-border-subtle px-4 py-8 text-center text-xs text-muted-foreground">
        暂无审计记录
      </div>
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
              onToggle={() => onExpandedAuditChange(expandedAudit === auditKey ? null : auditKey)}
            />
          </li>
        );
      })}
    </ul>
  );
}

function SshAuditRecordItem({
  record,
  expanded,
  onToggle,
}: {
  record: SshAuditRecord;
  expanded: boolean;
  onToggle: () => void;
}) {
  const detailsId = `ssh-audit-${record.createdAt.replace(/[^\w-]/g, "")}`;
  return (
    <div className="overflow-hidden rounded-lg border border-border-subtle bg-card">
      <button
        type="button"
        className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-ring"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={detailsId}
      >
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
          )}
          <span className="text-xs font-semibold text-foreground">{record.serverId}</span>
          <span className="truncate font-mono text-[10px] text-muted-foreground">
            {record.sessionId}
          </span>
          {record.elevated ? <Badge variant="warning">sudo 提权</Badge> : null}
          <ReviewBadge record={record} />
          <ExecutionBadge record={record} />
        </span>
        <span className="text-[11px] tabular-nums text-muted-foreground">{record.createdAt}</span>
      </button>

      <pre className="chat-scroll m-0 max-h-32 overflow-auto whitespace-pre-wrap break-all border-t border-border-subtle bg-muted/35 px-3 py-2 font-mono text-[11px] leading-5 text-foreground">
        {record.command}
      </pre>
      <div className="px-3 py-1.5 text-[11px] tabular-nums text-muted-foreground">
        {executionSummary(record)}
      </div>

      {expanded && (
        <div id={detailsId} className="space-y-3 border-t border-border-subtle bg-muted/20 p-3">
          <AuditInfoBlock title="命令审查 AI" tone={reviewTone(record)}>
            {reviewText(record)}
          </AuditInfoBlock>
          <AuditInfoBlock title="执行结果" tone={executionTone(record)}>
            {executionText(record)}
          </AuditInfoBlock>
          <SharedOutputBlock text={record.stdout} emptyHint="无标准输出" maxChars={20_000} />
          <SharedOutputBlock
            text={record.stderr}
            emptyHint="无错误输出"
            tone="error"
            maxChars={20_000}
          />
          {record.error ? (
            <AuditInfoBlock title="错误" tone="danger">
              {record.error}
            </AuditInfoBlock>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ReviewBadge({ record }: { record: SshAuditRecord }) {
  if (!record.review) return <Badge variant="neutral">未审查</Badge>;
  if (record.review.userApproved) return <Badge variant="success">经用户确认放行</Badge>;
  return (
    <Badge variant={record.review.allowed ? "success" : "danger"}>
      {record.review.allowed ? "审查通过" : "审查拦截"}
    </Badge>
  );
}

function ExecutionBadge({ record }: { record: SshAuditRecord }) {
  if (record.review && !record.review.allowed) return <Badge variant="neutral">未执行</Badge>;
  if (record.interactiveBlocked) return <Badge variant="warning">提示符中止</Badge>;
  if (record.error) return <Badge variant="danger">执行失败</Badge>;
  if (record.exitCode != null && record.exitCode !== 0)
    return <Badge variant="warning">退出异常</Badge>;
  return <Badge variant="success">已执行</Badge>;
}

function AuditInfoBlock({
  title,
  tone,
  children,
}: {
  title: string;
  tone: Tone;
  children: React.ReactNode;
}) {
  const boxTone: Record<Tone, string> = {
    success: "border-success/30 bg-success/5",
    danger: "border-destructive/30 bg-destructive/5",
    warning: "border-warning/35 bg-warning/5",
    muted: "border-border-subtle bg-card",
  };
  const titleTone: Record<Tone, string> = {
    success: "text-success",
    danger: "text-destructive",
    warning: "text-warning",
    muted: "text-muted-foreground",
  };
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2 text-xs leading-5 text-foreground-secondary",
        boxTone[tone],
      )}
    >
      <p className={cn("mb-0.5 text-[11px] font-semibold", titleTone[tone])}>{title}</p>
      <p className="whitespace-pre-wrap break-words">{children}</p>
    </div>
  );
}

function reviewText(record: SshAuditRecord): string {
  if (!record.review) return "未启用命令审查 AI，或该服务器关闭了执行前审查。";
  if (record.review.allowed) return record.review.reason || "审查通过，允许执行。";
  return record.review.reason || "审查拒绝，命令未执行。";
}

function executionText(record: SshAuditRecord): string {
  if (record.review && !record.review.allowed) return "未执行：命令被审查 AI 拦截。";
  if (record.interactiveBlocked) {
    const hint = record.promptHint ? `（判据：${record.promptHint}）` : "";
    return `已中止：输出停在交互提示符上${hint}。命令可能已发出，远端进程可能仍在运行，重跑前先核实。`;
  }
  if (record.promptHint) {
    return `终止时尾部停在疑似交互提示符上（${record.promptHint}），但未满足 8 秒证据窗口；按超时/异常结束处理，可考虑改用交互终端。`;
  }
  if (record.error) return `执行失败：${record.error}`;
  if (record.exitCode != null && record.exitCode !== 0) {
    return `执行完成但退出码非 0：exit=${record.exitCode}，duration=${record.durationMs ?? "-"}ms。`;
  }
  return `执行完成：exit=${record.exitCode ?? "unknown"}，duration=${record.durationMs ?? "-"}ms。`;
}

function executionSummary(record: SshAuditRecord): string {
  const exit =
    record.review && !record.review.allowed
      ? "审查拦截(未执行)"
      : record.interactiveBlocked
        ? "提示符中止(远端可能仍在运行)"
        : (record.exitCode ?? "error");
  const parts = [`exit=${exit}`, `duration=${record.durationMs ?? "-"}ms`];
  if (record.truncated) parts.push("已截断");
  if (record.error) parts.push(record.error);
  return parts.join(" · ");
}

function reviewTone(record: SshAuditRecord): Tone {
  if (!record.review) return "muted";
  return record.review.allowed ? "success" : "danger";
}

function executionTone(record: SshAuditRecord): Tone {
  if (record.review && !record.review.allowed) return "muted";
  if (record.interactiveBlocked) return "warning";
  if (record.error) return "danger";
  if (record.exitCode != null && record.exitCode !== 0) return "warning";
  return "success";
}
