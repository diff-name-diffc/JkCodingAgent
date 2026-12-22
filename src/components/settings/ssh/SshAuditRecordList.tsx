import type React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { SshAuditRecord } from "../../../types";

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
    return <div className="ai-settings-empty">暂无审计记录。</div>;
  }

  return (
    <div className="ai-ssh-audit-list">
      {records.map((record, index) => {
        const auditKey = `${record.createdAt}-${index}`;
        const expanded = expandedAudit === auditKey;
        return (
          <SshAuditRecordItem
            key={auditKey}
            record={record}
            expanded={expanded}
            onToggle={() => onExpandedAuditChange(expanded ? null : auditKey)}
          />
        );
      })}
    </div>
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
  return (
    <div className="ai-ssh-audit-record">
      <button type="button" className="ai-ssh-audit-header" onClick={onToggle}>
        <div className="ai-ssh-audit-title-wrap">
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span className="ai-ssh-audit-server">{record.serverId}</span>
          <span className="ai-ssh-audit-session">{record.sessionId}</span>
          {record.elevated ? <span className="ai-ssh-badge is-warning">sudo 提权</span> : null}
          <ReviewBadge record={record} />
          <ExecutionBadge record={record} />
        </div>
        <span className="ai-ssh-audit-date">{record.createdAt}</span>
      </button>

      <pre className="ai-ssh-audit-pre">{record.command}</pre>
      <div className="ai-ssh-audit-summary">{executionSummary(record)}</div>

      {expanded && (
        <div className="ai-ssh-audit-details">
          <AuditInfoBlock title="命令审查 AI" tone={reviewTone(record)}>
            {reviewText(record)}
          </AuditInfoBlock>
          <AuditInfoBlock title="执行结果" tone={executionTone(record)}>
            {executionText(record)}
          </AuditInfoBlock>
          <OutputBlock title="标准输出" value={record.stdout} emptyText="无标准输出" />
          <OutputBlock title="标准错误" value={record.stderr} emptyText="无错误输出" />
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
  if (!record.review) {
    return <span className="ai-ssh-badge is-muted">未审查</span>;
  }
  if (record.review.userApproved) {
    return <span className="ai-ssh-badge is-success">经用户确认放行</span>;
  }
  return (
    <span className={record.review.allowed ? "ai-ssh-badge is-success" : "ai-ssh-badge is-danger"}>
      {record.review.allowed ? "审查通过" : "审查拦截"}
    </span>
  );
}

function ExecutionBadge({ record }: { record: SshAuditRecord }) {
  if (record.review && !record.review.allowed) {
    return <span className="ai-ssh-badge is-muted">未执行</span>;
  }
  if (record.interactiveBlocked) {
    return <span className="ai-ssh-badge is-warning">提示符中止</span>;
  }
  if (record.error) {
    return <span className="ai-ssh-badge is-danger">执行失败</span>;
  }
  if (record.exitCode != null && record.exitCode !== 0) {
    return <span className="ai-ssh-badge is-warning">退出异常</span>;
  }
  return <span className="ai-ssh-badge is-success">已执行</span>;
}

function AuditInfoBlock({
  title,
  tone,
  children,
}: {
  title: string;
  tone: "success" | "danger" | "warning" | "muted";
  children: React.ReactNode;
}) {
  return (
    <div className={`ai-ssh-info-block is-${tone}`}>
      <div className="ai-ssh-info-title">{title}</div>
      <div>{children}</div>
    </div>
  );
}

function OutputBlock({
  title,
  value,
  emptyText,
}: {
  title: string;
  value: string;
  emptyText: string;
}) {
  const trimmed = value.trim();
  return (
    <div>
      <div className="ai-ssh-output-title">{title}</div>
      <pre className="ai-ssh-audit-pre ai-ssh-output-pre">
        {trimmed.length > 0 ? value : emptyText}
      </pre>
    </div>
  );
}

function reviewText(record: SshAuditRecord): string {
  if (!record.review) {
    return "未启用命令审查 AI，或该服务器关闭了执行前审查。";
  }
  if (record.review.allowed) {
    return record.review.reason || "审查通过，允许执行。";
  }
  return record.review.reason || "审查拒绝，命令未执行。";
}

function executionText(record: SshAuditRecord): string {
  if (record.review && !record.review.allowed) {
    return "未执行：命令被审查 AI 拦截。";
  }
  if (record.interactiveBlocked) {
    const hint = record.promptHint ? `（判据：${record.promptHint}）` : "";
    return `已中止：输出停在交互提示符上${hint}。命令可能已发出，远端进程可能仍在运行，重跑前先核实。`;
  }
  if (record.promptHint) {
    // 只读诊断：终止时尾部像提示符，但没等到证据窗口（多为硬超时/信号终止）。
    return `终止时尾部停在疑似交互提示符上（${record.promptHint}），但未满足 8 秒证据窗口；按超时/异常结束处理，可考虑改用 ssh_term_* 交互终端。`;
  }
  if (record.error) {
    return `执行失败：${record.error}`;
  }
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
  if (record.truncated) {
    parts.push("truncated");
  }
  if (record.error) {
    parts.push(record.error);
  }
  return parts.join(" · ");
}

function reviewTone(record: SshAuditRecord): "success" | "danger" | "muted" {
  if (!record.review) {
    return "muted";
  }
  return record.review.allowed ? "success" : "danger";
}

function executionTone(record: SshAuditRecord): "success" | "danger" | "warning" | "muted" {
  if (record.review && !record.review.allowed) {
    return "muted";
  }
  if (record.interactiveBlocked) {
    return "warning";
  }
  if (record.error) {
    return "danger";
  }
  if (record.exitCode != null && record.exitCode !== 0) {
    return "warning";
  }
  return "success";
}
