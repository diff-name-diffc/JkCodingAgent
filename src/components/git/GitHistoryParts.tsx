import { memo, type ReactNode } from "react";
import {
  GitBranch as GitBranchIcon,
  GitCommit as GitCommitIcon,
  Loader2,
  Tag,
  X,
} from "lucide-react";
import { fileDir, fileName } from "../../utils/filePaths";
import { formatRelativeTime } from "../../utils/format";
import { cn } from "../../lib/cn";
import { FileGlyph } from "../../file-icons";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

export interface GitCommit {
  hash: string;
  short_hash: string;
  author: string;
  date: string;
  message: string;
  refs: string[];
}

export interface GitCommitDetail {
  hash: string;
  short_hash: string;
  author: string;
  date: string;
  message: string;
  files: GitCommitFile[];
  total_additions: number;
  total_deletions: number;
}

export interface GitCommitFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

function statusClass(status: string): string {
  if (status === "A") return "text-success";
  if (status === "D") return "text-destructive";
  if (status === "R") return "text-info";
  return "text-warning";
}

export const CommitRow = memo(function CommitRow({
  commit,
  isSelected,
  isMainActive = false,
  onSelect,
}: {
  commit: GitCommit;
  isSelected: boolean;
  isMainActive?: boolean;
  onSelect: (commit: GitCommit) => void | Promise<void>;
}) {
  const active = isSelected || isMainActive;
  const subject = commit.message.split("\n", 1)[0] || commit.message;

  return (
    <li className="px-1.5">
      <button
        type="button"
        onClick={() => onSelect(commit)}
        aria-current={isMainActive ? "true" : undefined}
        title={commit.message}
        className={cn(
          "relative flex w-full items-start gap-2.5 rounded-lg px-2 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          active ? "bg-surface-selected" : "hover:bg-muted",
        )}
      >
        <span
          className="relative mt-1 flex size-3 shrink-0 items-center justify-center"
          aria-hidden="true"
        >
          <span
            className={cn(
              "size-2 rounded-full ring-2 ring-sidebar",
              active ? "bg-primary" : "bg-control-border",
            )}
          />
        </span>

        <span className="min-w-0 flex-1 space-y-1">
          <span className="block truncate text-xs font-medium leading-4 text-foreground">
            {subject}
          </span>
          {commit.refs.length > 0 && (
            <span className="flex flex-wrap gap-1">
              {commit.refs.map((ref) => {
                const isTag = ref.startsWith("tag:");
                const text = ref.replace(/^tag:\s*/, "").trim();
                return (
                  <Badge
                    key={ref}
                    variant={isTag ? "warning" : "outline"}
                    className="max-w-32 px-1.5 text-2xs font-normal"
                  >
                    {isTag ? <Tag aria-hidden="true" /> : <GitBranchIcon aria-hidden="true" />}
                    <span className="truncate">{text}</span>
                  </Badge>
                );
              })}
            </span>
          )}
          <span className="flex min-w-0 items-center gap-2 text-2xs text-muted-foreground">
            <span className="shrink-0 font-mono text-foreground-secondary">
              {commit.short_hash}
            </span>
            <span className="min-w-0 flex-1 truncate">{commit.author}</span>
            <span className="shrink-0 tabular-nums" title={commit.date}>
              {formatRelativeTime(commit.date)}
            </span>
          </span>
        </span>
      </button>
    </li>
  );
});

export function CommitDetailPanel({
  detail,
  loading,
  onFileClick,
  onClose,
}: {
  detail: GitCommitDetail;
  loading: boolean;
  onFileClick?: (path: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-card">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
          <GitCommitIcon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="font-mono">{detail.short_hash}</span>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="关闭提交详情"
          title="关闭详情"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>

      {loading ? (
        <div
          className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground"
          role="status"
        >
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          加载提交详情…
        </div>
      ) : (
        <div className="chat-scroll min-h-0 flex-1 overflow-y-auto p-3">
          <p className="whitespace-pre-wrap break-words text-xs font-medium leading-5 text-foreground">
            {detail.message}
          </p>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
            <span className="truncate">{detail.author}</span>
            <span>·</span>
            <span className="tabular-nums" title={detail.date}>
              {formatRelativeTime(detail.date)}
            </span>
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-2.5 py-2 text-2xs text-muted-foreground">
            <span>{detail.files.length} 个文件</span>
            <span className="font-mono tabular-nums text-success">+{detail.total_additions}</span>
            <span className="font-mono tabular-nums text-destructive">
              -{detail.total_deletions}
            </span>
          </div>

          <ul className="mt-3 space-y-0.5" role="list" aria-label="提交内变更文件">
            {detail.files.map((f) => {
              const name = fileName(f.path);
              const dir = fileDir(f.path);
              const body: ReactNode = (
                <>
                  <span
                    className={cn(
                      "w-4 shrink-0 text-center font-mono text-2xs font-semibold",
                      statusClass(f.status),
                    )}
                  >
                    {f.status}
                  </span>
                  <FileGlyph path={f.path} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-foreground">{name}</span>
                    {dir && (
                      <span className="block truncate font-mono text-2xs text-muted-foreground">
                        {dir}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-mono text-2xs tabular-nums text-success">
                    +{f.additions}
                  </span>
                  <span className="shrink-0 font-mono text-2xs tabular-nums text-destructive">
                    -{f.deletions}
                  </span>
                </>
              );
              return (
                <li key={f.path}>
                  {onFileClick ? (
                    <button
                      type="button"
                      onClick={() => onFileClick(f.path)}
                      title={f.path}
                      className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {body}
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5 px-1.5 py-1.5">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
