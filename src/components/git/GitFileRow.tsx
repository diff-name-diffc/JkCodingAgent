import { memo, type ReactNode } from "react";
import { fileDir, fileName } from "../../utils/filePaths";
import { getGitStatusLabel } from "../../utils/format";
import { FileGlyph } from "../../file-icons";
import { cn } from "../../lib/cn";

const statuses: Record<string, [string, string]> = {
  A: ["已新增", "text-success"],
  "?": ["未跟踪", "text-success"],
  D: ["已删除", "text-destructive"],
  R: ["已重命名", "text-info"],
  U: ["存在冲突", "text-destructive"],
  M: ["已修改", "text-warning"],
};

export const GitFileRow = memo(function GitFileRow({
  file,
  active,
  onOpen,
  children,
}: {
  file: { path: string; status: string; origin_path?: string | null };
  active?: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  const { path, status, origin_path } = file;
  const [meaning, color] = statuses[status] ?? [status, "text-muted-foreground"];
  const name = fileName(path);
  const dir = fileDir(path);
  const oldName = origin_path && fileName(origin_path);
  return (
    <div
      className={cn(
        "flex items-center gap-1 rounded-lg pe-1",
        active ? "bg-surface-selected" : "hover:bg-muted",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? "true" : undefined}
        title={origin_path ? `${origin_path} → ${path}` : path}
        className="flex min-h-control-lg min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-control-touch"
      >
        <span
          className={cn("w-4 shrink-0 text-center font-mono text-2xs font-semibold", color)}
          title={meaning}
        >
          <span aria-hidden>{getGitStatusLabel(status)}</span>
          <span className="sr-only">{meaning}</span>
        </span>
        <FileGlyph path={path} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium leading-4">
            {oldName && oldName !== name ? `${oldName} → ${name}` : name}
          </span>
          {dir && (
            <span className="block truncate font-mono text-2xs text-muted-foreground">{dir}</span>
          )}
        </span>
      </button>
      {children}
    </div>
  );
});
