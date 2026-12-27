import { memo, type ReactNode } from "react";
import { AlertCircle, ChevronDown, ChevronRight, Minus, Plus, X } from "lucide-react";
import { fileDir, fileName } from "../../utils/filePaths";
import { getGitStatusLabel } from "../../utils/format";
import { cn } from "../../lib/cn";
import { FileGlyph } from "../../file-icons";
import { Badge } from "../ui/badge";

export interface GitFileChange {
  path: string;
  status: string;
  staged: boolean;
  origin_path?: string | null;
}

export function ErrorRow({
  message,
  retry,
  onDismiss,
}: {
  message: string;
  retry: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      className="mx-1 mb-2 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive"
      role="alert"
    >
      <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words leading-5">{message}</span>
      <button
        type="button"
        onClick={retry}
        className="shrink-0 rounded-xs px-1.5 py-0.5 text-2xs font-medium hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-ring"
        title="重试"
      >
        重试
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="关闭错误提示"
        title="关闭"
        className="flex size-6 shrink-0 items-center justify-center rounded-xs hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </div>
  );
}

export function TopSectionHeader({
  label,
  count,
  collapsed,
  onToggleCollapse,
}: {
  label: string;
  count: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggleCollapse}
      className="flex min-h-8 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
      aria-expanded={!collapsed}
    >
      {collapsed ? (
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
      ) : (
        <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <Badge variant="neutral" className="px-1.5 py-0 text-2xs tabular-nums">
        {count}
      </Badge>
    </button>
  );
}

export function SectionHeader({
  label,
  count,
  actionIcon,
  actionTitle,
  onAction,
}: {
  label: string;
  count: number;
  actionIcon?: ReactNode;
  actionTitle?: string;
  onAction?: () => void;
}) {
  return (
    <div className="mt-1 flex min-h-7 items-center justify-between gap-2 px-2 text-2xs font-medium text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <span>{label}</span>
        <span className="tabular-nums">{count}</span>
      </span>
      {onAction && (
        <button
          type="button"
          onClick={onAction}
          title={actionTitle}
          aria-label={actionTitle}
          className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary-soft hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
        >
          {actionIcon ?? <Plus className="size-3" aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}

function statusTextClass(status: string): string {
  switch (status) {
    case "A":
    case "?":
      return "text-success";
    case "D":
      return "text-destructive";
    case "R":
      return "text-info";
    case "M":
      return "text-warning";
    default:
      return "text-muted-foreground";
  }
}

export const FileRow = memo(function FileRow({
  change,
  isActive = false,
  onOpen,
  onToggle,
}: {
  change: GitFileChange;
  isActive?: boolean;
  onOpen: (change: GitFileChange) => void;
  onToggle: (change: GitFileChange) => void;
}) {
  const name = fileName(change.path);
  const dir = fileDir(change.path);
  const label = getGitStatusLabel(change.status);
  const statusMeaning: string =
    change.status === "A"
      ? "已新增"
      : change.status === "D"
        ? "已删除"
        : change.status === "R"
          ? "已重命名"
          : change.status === "?"
            ? "未跟踪"
            : change.status === "U"
              ? "存在冲突"
              : "已修改";
  const originName = change.origin_path ? fileName(change.origin_path) : null;
  const isRename =
    change.status.toUpperCase() === "R" && originName !== null && originName !== name;
  const displayName = isRename ? `${originName} → ${name}` : name;
  const titleText = isRename ? `${change.origin_path} → ${change.path}` : change.path;
  const toggleLabel = change.staged ? `取消暂存 ${name}` : `暂存 ${name}`;

  return (
    <li
      className={cn(
        "group flex min-h-10 items-center rounded-lg transition-colors",
        isActive ? "bg-surface-selected" : "hover:bg-muted",
      )}
    >
      <button
        type="button"
        onClick={() => onOpen(change)}
        title={titleText}
        aria-current={isActive ? "true" : undefined}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span
          className={cn(
            "w-4 shrink-0 text-center font-mono text-2xs font-semibold",
            statusTextClass(change.status),
          )}
          title={statusMeaning}
        >
          <span aria-hidden="true">{label}</span>
          <span className="sr-only">状态：{statusMeaning}</span>
        </span>
        <FileGlyph path={change.path} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium leading-4 text-foreground">
            {displayName}
          </span>
          {dir && (
            <span className="mt-0.5 block truncate font-mono text-2xs leading-3.5 text-muted-foreground">
              {dir}
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        onClick={() => onToggle(change)}
        title={change.staged ? "取消暂存" : "暂存"}
        aria-label={toggleLabel}
        className="mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary-soft hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {change.staged ? (
          <Minus className="size-3.5" aria-hidden="true" />
        ) : (
          <Plus className="size-3.5" aria-hidden="true" />
        )}
      </button>
    </li>
  );
});
