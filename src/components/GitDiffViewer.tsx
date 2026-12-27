import { memo, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  X,
  FileCode,
  FileText,
  FilePlus2,
  FileMinus2,
  ArrowRightLeft,
  Binary,
  Columns2,
  Rows2,
} from "lucide-react";
import { FileGlyph } from "../file-icons";
import { cn } from "../lib/cn";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import {
  diffFileDisplayPath,
  parseUnifiedDiff,
  type DiffHunk,
  type DiffLineInfo,
  type ParsedDiffFile,
} from "../lib/git-diff";
import { buildSplitRows, type SplitRow, type SplitSide } from "../lib/git-diff-split";
import { loadDiffViewMode, saveDiffViewMode, type DiffViewMode } from "../lib/diff-view-prefs";

interface Props {
  projectPath: string;
  mode: "commit" | "file" | "commit-file";
  commitHash?: string;
  filePath?: string;
  staged?: boolean;
  title: string;
  onClose: () => void;
}

function FileStatusIcon({ file }: { file: ParsedDiffFile }) {
  if (file.isNew)
    return <FilePlus2 className="size-icon-sm shrink-0 text-success" aria-hidden="true" />;
  if (file.isDeleted) {
    return <FileMinus2 className="size-icon-sm shrink-0 text-destructive" aria-hidden="true" />;
  }
  if (file.renameFrom && file.renameTo) {
    return (
      <ArrowRightLeft
        className="size-icon-sm shrink-0 text-foreground-secondary"
        aria-hidden="true"
      />
    );
  }
  if (file.isBinary) {
    return <Binary className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />;
  }
  return <FileText className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />;
}

export function GitDiffViewer({
  projectPath,
  mode,
  commitHash,
  filePath,
  staged,
  title,
  onClose,
}: Props) {
  const [diff, setDiff] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<DiffViewMode>(() => loadDiffViewMode());
  const [reloadNonce, setReloadNonce] = useState(0);

  const toggleViewMode = () => {
    setViewMode((prev) => {
      const next: DiffViewMode = prev === "split" ? "unified" : "split";
      saveDiffViewMode(next);
      return next;
    });
  };

  useEffect(() => {
    setLoading(true);
    setError(null);

    const load = async () => {
      try {
        const canLoad =
          (mode === "commit" && !!commitHash) ||
          (mode === "commit-file" && !!commitHash && filePath !== undefined) ||
          (mode === "file" && filePath !== undefined);
        if (!canLoad) {
          setDiff("");
          return;
        }
        const result = await invoke<string>("git_diff", {
          projectPath,
          mode,
          commitHash: commitHash ?? null,
          filePath: filePath ?? null,
          staged: staged ?? false,
        });
        setDiff(result);
      } catch (e) {
        setError(String(e));
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, [projectPath, mode, commitHash, filePath, staged, reloadNonce]);

  const parsedFiles = useMemo(() => parseUnifiedDiff(diff), [diff]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle bg-card px-3">
        {filePath ? (
          <FileGlyph path={filePath} className="size-icon-lg" />
        ) : (
          <FileCode className="size-icon-md text-muted-foreground" aria-hidden="true" />
        )}
        <span
          className="min-w-0 flex-1 truncate font-mono text-xs font-medium text-foreground"
          title={title}
        >
          {title}
        </span>
        <Button
          type="button"
          variant={viewMode === "split" ? "secondary" : "ghost"}
          size="icon-sm"
          onClick={toggleViewMode}
          aria-label={viewMode === "split" ? "切换到单栏视图" : "切换到并排视图"}
          aria-pressed={viewMode === "split"}
          title={viewMode === "split" ? "切换到单栏视图" : "切换到并排视图"}
        >
          {viewMode === "split" ? <Rows2 aria-hidden="true" /> : <Columns2 aria-hidden="true" />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label="关闭差异视图"
          title="关闭差异视图"
        >
          <X aria-hidden="true" />
        </Button>
      </div>

      <div className="chat-scroll min-h-0 flex-1 overflow-auto">
        {loading ? (
          <DiffEmptyState text="正在加载差异…" />
        ) : error ? (
          <div
            className="m-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs leading-5 text-destructive"
            role="alert"
          >
            <span className="min-w-0 flex-1 break-words">{error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              重试
            </Button>
          </div>
        ) : diff.trim() === "" ? (
          <DiffEmptyState text="没有变更" />
        ) : (
          <div className="select-text py-2.5 pb-4 font-mono text-sm leading-5">
            {parsedFiles.map((file, fi) => (
              <DiffFileSection key={fi} file={file} viewMode={viewMode} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function DiffEmptyState({ text }: { text: string }) {
  return (
    <div className="px-6 py-8 text-center font-sans text-xs text-muted-foreground" role="status">
      {text}
    </div>
  );
}

const DiffFileSection = memo(function DiffFileSection({
  file,
  viewMode,
}: {
  file: ParsedDiffFile;
  viewMode: DiffViewMode;
}) {
  const isRename = file.renameFrom !== null && file.renameTo !== null;
  const displayPath = diffFileDisplayPath(file);

  return (
    <section>
      {file.header && (
        <div className="sticky top-0 z-2 flex items-center gap-2 border-b border-border-subtle bg-muted px-3.5 py-2 font-sans text-xs font-semibold text-foreground">
          <FileStatusIcon file={file} />
          <FileGlyph path={displayPath} className="size-icon-lg" />
          {isRename ? (
            <span
              className="min-w-0 flex-1 truncate font-mono text-xs"
              title={`${file.renameFrom} → ${file.renameTo}`}
            >
              <span className="text-muted-foreground line-through">{file.renameFrom}</span>
              <span className="mx-1 text-muted-foreground">→</span>
              <span className="font-semibold text-foreground">{file.renameTo}</span>
              {file.similarity !== null && (
                <Badge variant="neutral" className="ml-2 font-sans font-normal">
                  相似度 {file.similarity}%
                </Badge>
              )}
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate font-mono text-xs" title={displayPath}>
              {displayPath}
            </span>
          )}
        </div>
      )}

      {file.isBinary ? (
        <div className="flex min-h-16 items-center justify-center border-b border-border-subtle bg-muted font-sans text-xs text-muted-foreground">
          二进制文件，不支持文本差异展示
        </div>
      ) : (
        file.hunks.map((hunk, hi) => (
          <div key={hi}>
            <div className="select-none border-t border-border-subtle bg-muted pl-24 pr-3.5 py-1 font-mono text-xs leading-5 text-foreground-secondary">
              {hunk.header}
            </div>
            {viewMode === "split" ? (
              <SplitHunkRows hunk={hunk} />
            ) : (
              hunk.lines.map((line, li) => <DiffLineRow key={li} line={line} />)
            )}
          </div>
        ))
      )}
    </section>
  );
});

const DIFF_ROW_BG: Record<DiffLineInfo["type"], string> = {
  add: "bg-success/10",
  del: "bg-destructive/10",
  ctx: "",
};

const DIFF_SIGN_COLOR: Record<DiffLineInfo["type"], string> = {
  add: "text-success",
  del: "text-destructive",
  ctx: "text-muted-foreground",
};

const LINE_NUMBER_CLASS =
  "w-10 shrink-0 select-none pr-2 text-right text-2xs tabular-nums text-muted-foreground";

const DiffLineRow = memo(function DiffLineRow({ line }: { line: DiffLineInfo }) {
  const signChar = line.type === "add" ? "+" : line.type === "del" ? "−" : " ";

  return (
    <div className={cn("flex min-h-5 whitespace-pre", DIFF_ROW_BG[line.type])}>
      <span className={LINE_NUMBER_CLASS}>{line.oldLn ?? ""}</span>
      <span className={LINE_NUMBER_CLASS}>{line.newLn ?? ""}</span>
      <span
        className={cn(
          "w-4 shrink-0 select-none text-center font-semibold",
          DIFF_SIGN_COLOR[line.type],
        )}
        aria-hidden="true"
      >
        {signChar}
      </span>
      <span className="min-w-0 flex-1 pr-3.5 text-foreground">{line.content || " "}</span>
    </div>
  );
});

/**
 * 单个 hunk 的 split 行：buildSplitRows 含配对行的词级 diff 计算（O(m·n)），
 * 以 hunk 身份 memo——parsedFiles 已由上层 useMemo 稳定，viewMode 切换等
 * 重渲染命中缓存不重算。
 */
const SplitHunkRows = memo(function SplitHunkRows({ hunk }: { hunk: DiffHunk }) {
  const rows = useMemo(() => buildSplitRows(hunk), [hunk]);
  return (
    <>
      {rows.map((row, ri) => (
        <SplitRowView key={ri} row={row} />
      ))}
    </>
  );
});

const SplitRowView = memo(function SplitRowView({ row }: { row: SplitRow }) {
  return (
    <div className="grid grid-cols-2">
      <SplitSideView side={row.left} isLeft />
      <SplitSideView side={row.right} />
    </div>
  );
});

const SPLIT_SIDE_BG: Record<SplitSide["type"], string> = {
  add: "bg-success/10",
  del: "bg-destructive/10",
  empty: "bg-muted/50",
  ctx: "",
};

function SplitSideView({ side, isLeft }: { side: SplitSide; isLeft?: boolean }) {
  if (side.type === "empty") {
    return (
      <div
        className={cn(
          "min-h-5 min-w-0",
          SPLIT_SIDE_BG.empty,
          isLeft && "border-r border-border-subtle",
        )}
        aria-hidden="true"
      />
    );
  }

  const signChar = side.type === "add" ? "+" : side.type === "del" ? "−" : " ";

  return (
    <div
      className={cn(
        "flex min-h-5 min-w-0",
        SPLIT_SIDE_BG[side.type],
        isLeft && "border-r border-border-subtle",
      )}
    >
      <span className={LINE_NUMBER_CLASS}>{side.ln ?? ""}</span>
      <span
        className={cn(
          "w-4 shrink-0 select-none text-center font-semibold",
          DIFF_SIGN_COLOR[side.type],
        )}
        aria-hidden="true"
      >
        {signChar}
      </span>
      <span className="min-w-0 flex-1 pr-2.5 break-words whitespace-pre-wrap text-foreground">
        {side.segments
          ? side.segments.map((seg, si) =>
              seg.hl ? (
                <span
                  key={si}
                  className={cn(
                    "rounded-xs",
                    side.type === "add" ? "bg-success/20" : "bg-destructive/20",
                  )}
                >
                  {seg.text}
                </span>
              ) : (
                seg.text
              ),
            )
          : side.content || " "}
      </span>
    </div>
  );
}
