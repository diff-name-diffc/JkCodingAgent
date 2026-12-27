import { useCopy } from "../../hooks/use-copy";
import { Check, Copy, Eye, PencilLine } from "lucide-react";
import {
  collapseMiddlePath,
  getPathDirectory,
  getRelativePathDisplay,
} from "../../utils/filePaths";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

export type FileSaveStatus = "idle" | "saving" | "saved" | "error";
const statusLabels = {
  saving: ["保存中", "outline"],
  saved: ["已保存", "success"],
  error: ["保存失败", "danger"],
} as const;
export function FilePaneHeader({
  projectPath,
  filePath,
  saveStatus = "idle",
  meta = null,
  previewMode = false,
  onTogglePreview,
}: {
  projectPath: string;
  filePath: string;
  saveStatus?: FileSaveStatus;
  meta?: string | null;
  previewMode?: boolean;
  onTogglePreview?: () => void;
}) {
  const { copied, copy } = useCopy(filePath);
  const relativeDir = getPathDirectory(getRelativePathDisplay(projectPath, filePath));
  const savePill = saveStatus === "idle" ? null : statusLabels[saveStatus];

  return (
    <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-card px-3 py-1.5 text-xs">
      <div className="flex min-w-0 items-center gap-1.5" title={filePath}>
        {relativeDir ? (
          <span className="min-w-0 truncate font-mono text-2xs text-muted-foreground">
            {collapseMiddlePath(relativeDir, 48)}
          </span>
        ) : (
          <span className="text-2xs text-muted-foreground">根目录</span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={copy}
          aria-label={copied ? "已复制文件路径" : "复制完整路径"}
          title={copied ? "已复制" : "复制完整路径"}
          className="size-6"
        >
          {copied ? (
            <Check className="text-success" aria-hidden="true" />
          ) : (
            <Copy aria-hidden="true" />
          )}
        </Button>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {meta ? <Badge variant="outline">{meta}</Badge> : null}
        {savePill ? <Badge variant={savePill[1]}>{savePill[0]}</Badge> : null}
        {onTogglePreview ? (
          <Button
            type="button"
            variant={previewMode ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={previewMode}
            onClick={onTogglePreview}
            className="h-7 px-2 text-xs"
          >
            {previewMode ? <PencilLine aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {previewMode ? "编辑" : "预览"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
