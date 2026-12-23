import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, Eye, PencilLine } from "lucide-react";
import {
  collapseMiddlePath,
  getPathDirectory,
  getRelativePathDisplay,
} from "../../utils/filePaths";
import { Badge, type BadgeProps } from "../ui/badge";
import { Button } from "../ui/button";

export type FileSaveStatus = "idle" | "saving" | "saved" | "error";
type FileTone = "default" | "success" | "error" | "warning";

function FileStatusPill({ children, tone = "default" }: { children: ReactNode; tone?: FileTone }) {
  const variant: Record<FileTone, NonNullable<BadgeProps["variant"]>> = {
    default: "outline",
    success: "success",
    error: "danger",
    warning: "warning",
  };
  return <Badge variant={variant[tone]}>{children}</Badge>;
}

function savePillProps(status: FileSaveStatus): { label: string; tone: FileTone } | null {
  switch (status) {
    case "saving":
      return { label: "保存中", tone: "default" };
    case "saved":
      return { label: "已保存", tone: "success" };
    case "error":
      return { label: "保存失败", tone: "error" };
    default:
      return null;
  }
}

export function FilePaneHeader({
  projectPath,
  filePath,
  saveStatus = "idle",
  meta = null,
  isMarkdown = false,
  previewMode = false,
  onTogglePreview,
}: {
  projectPath: string;
  filePath: string;
  saveStatus?: FileSaveStatus;
  meta?: string | null;
  isMarkdown?: boolean;
  previewMode?: boolean;
  onTogglePreview?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copiedResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copiedResetRef.current) clearTimeout(copiedResetRef.current);
    },
    [],
  );

  const handleCopyPath = useCallback(() => {
    navigator.clipboard.writeText(filePath).catch(() => undefined);
    setCopied(true);
    if (copiedResetRef.current) clearTimeout(copiedResetRef.current);
    copiedResetRef.current = setTimeout(() => setCopied(false), 1500);
  }, [filePath]);

  const relativeDir = getPathDirectory(getRelativePathDisplay(projectPath, filePath));
  const savePill = savePillProps(saveStatus);

  return (
    <div className="flex min-h-10 items-center justify-between gap-3 border-b border-border-subtle bg-card px-3 py-1.5 text-xs">
      <div className="flex min-w-0 items-center gap-1.5" title={filePath}>
        {relativeDir ? (
          <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
            {collapseMiddlePath(relativeDir, 48)}
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">根目录</span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={handleCopyPath}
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
        {meta ? <FileStatusPill>{meta}</FileStatusPill> : null}
        {savePill ? <FileStatusPill tone={savePill.tone}>{savePill.label}</FileStatusPill> : null}
        {isMarkdown && onTogglePreview ? (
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
