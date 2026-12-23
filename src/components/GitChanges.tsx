import { useState, useEffect, useCallback, useId } from "react";
import { invoke } from "@tauri-apps/api/core";
import { GitCommit, GitPullRequest, Loader2, Minus, Plus, RefreshCw, Sparkles } from "lucide-react";
import { useCancellableInvoke } from "../hooks/useCancellableInvoke";
import { fileName } from "../utils";
import {
  ErrorRow,
  FileRow,
  SectionHeader,
  TopSectionHeader,
  type GitFileChange,
} from "./git/GitChangesParts";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface ActiveFileDiff {
  path: string;
  staged: boolean;
}

interface ActionError {
  message: string;
  retry: () => void;
}

export function GitChanges({
  projectPath,
  onFileSelect,
  activeFileDiff = null,
}: {
  projectPath: string;
  onFileSelect: (filePath: string, staged: boolean, label: string) => void;
  activeFileDiff?: ActiveFileDiff | null;
}) {
  const [changes, setChanges] = useState<GitFileChange[]>([]);
  const [loading, setLoading] = useState(false);
  const [commitMsg, setCommitMsg] = useState("");
  const [committing, setCommitting] = useState(false);
  const [generatingMsg, setGeneratingMsg] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stageError, setStageError] = useState<ActionError | null>(null);
  const [commitError, setCommitError] = useState<ActionError | null>(null);
  const [commitMsgError, setCommitMsgError] = useState(false);
  const [trackedCollapsed, setTrackedCollapsed] = useState(false);
  const [untrackedCollapsed, setUntrackedCollapsed] = useState(false);
  const commitInputId = useId();
  const messageErrorId = useId();

  const { safeInvoke, isCancelled } = useCancellableInvoke();

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await safeInvoke<GitFileChange[]>("git_status", { projectPath });
      if (result === null) return;
      setChanges(result);
    } catch (e) {
      if (!isCancelled()) setLoadError(String(e));
    } finally {
      if (!isCancelled()) setLoading(false);
    }
  }, [projectPath, safeInvoke, isCancelled]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const trackedFiles = changes.filter((c) => c.status !== "?");
  const untrackedFiles = changes.filter((c) => c.status === "?");
  const stagedFiles = trackedFiles.filter((c) => c.staged);
  const unstagedFiles = trackedFiles.filter((c) => !c.staged);
  const nothingStaged = stagedFiles.length === 0;

  const stageToggle = useCallback(
    async (c: GitFileChange) => {
      setStageError(null);
      try {
        await safeInvoke<void>("git_stage", {
          projectPath,
          files: [c.path],
          unstage: c.staged,
        });
        await refresh();
      } catch (err) {
        if (!isCancelled())
          setStageError({ message: String(err), retry: () => void stageToggle(c) });
      }
    },
    [projectPath, safeInvoke, isCancelled, refresh],
  );

  const handleRowToggle = useCallback((c: GitFileChange) => void stageToggle(c), [stageToggle]);
  const handleRowOpen = useCallback(
    (c: GitFileChange) => {
      const suffix = c.status === "?" ? "（未跟踪）" : c.staged ? "（已暂存）" : "（未暂存）";
      onFileSelect(c.path, c.staged, `${fileName(c.path)}${suffix}`);
    },
    [onFileSelect],
  );

  const handleStageAll = async () => {
    setStageError(null);
    try {
      await safeInvoke<void>("git_stage", {
        projectPath,
        files: unstagedFiles.map((c) => c.path),
      });
      await refresh();
    } catch (err) {
      if (!isCancelled())
        setStageError({ message: String(err), retry: () => void handleStageAll() });
    }
  };

  const handleUnstageAll = async () => {
    setStageError(null);
    try {
      await safeInvoke<void>("git_stage", {
        projectPath,
        files: stagedFiles.map((c) => c.path),
        unstage: true,
      });
      await refresh();
    } catch (err) {
      if (!isCancelled())
        setStageError({ message: String(err), retry: () => void handleUnstageAll() });
    }
  };

  const handleGenerateMsg = async () => {
    setGeneratingMsg(true);
    setCommitError(null);
    try {
      const msg = await safeInvoke<string>("generate_commit_message", { projectPath });
      if (msg === null) return;
      setCommitMsg(msg);
      if (commitMsgError) setCommitMsgError(false);
    } catch (err) {
      if (!isCancelled())
        setCommitError({ message: String(err), retry: () => void handleGenerateMsg() });
    } finally {
      if (!isCancelled()) setGeneratingMsg(false);
    }
  };

  const handleCommit = async () => {
    if (!commitMsg.trim()) {
      setCommitMsgError(true);
      document.getElementById(commitInputId)?.focus();
      return;
    }
    setCommitMsgError(false);
    setCommitting(true);
    setCommitError(null);
    try {
      await invoke("git_commit", { projectPath, message: commitMsg.trim() });
      setCommitMsg("");
      await refresh();
    } catch (err) {
      setCommitError({ message: String(err), retry: () => void handleCommit() });
    } finally {
      setCommitting(false);
    }
  };

  const commitDisabled = committing || generatingMsg || nothingStaged;

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 px-2.5 text-[11px] text-muted-foreground">
        <span className="tabular-nums">
          {changes.length === 0 ? "工作区干净" : `${changes.length} 个文件变更`}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="刷新变更列表"
          title="刷新变更列表"
          onClick={() => void refresh()}
          disabled={loading}
        >
          <RefreshCw
            className={loading ? "animate-spin motion-reduce:animate-none" : ""}
            aria-hidden="true"
          />
        </Button>
      </div>

      <div className="chat-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {loadError && (
          <ErrorRow
            message={loadError}
            retry={() => void refresh()}
            onDismiss={() => setLoadError(null)}
          />
        )}
        {stageError && (
          <ErrorRow
            message={stageError.message}
            retry={stageError.retry}
            onDismiss={() => setStageError(null)}
          />
        )}

        {changes.length === 0 && !loading && !loadError && (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-xs text-muted-foreground">
            <GitPullRequest className="size-5 text-muted-foreground/70" aria-hidden="true" />
            <span>暂无未提交变更</span>
          </div>
        )}

        {trackedFiles.length > 0 && (
          <div className="mb-2">
            <TopSectionHeader
              label="跟踪文件变更"
              count={trackedFiles.length}
              collapsed={trackedCollapsed}
              onToggleCollapse={() => setTrackedCollapsed((v) => !v)}
            />
            {!trackedCollapsed && (
              <>
                {stagedFiles.length > 0 && (
                  <>
                    <SectionHeader
                      label="已暂存"
                      count={stagedFiles.length}
                      actionIcon={<Minus className="size-3" aria-hidden="true" />}
                      actionTitle="全部取消暂存"
                      onAction={() => void handleUnstageAll()}
                    />
                    <ul className="space-y-0.5 p-0" role="list" aria-label="已暂存文件">
                      {stagedFiles.map((c) => (
                        <FileRow
                          key={c.path}
                          change={c}
                          isActive={activeFileDiff?.path === c.path && activeFileDiff.staged}
                          onOpen={handleRowOpen}
                          onToggle={handleRowToggle}
                        />
                      ))}
                    </ul>
                  </>
                )}
                {unstagedFiles.length > 0 && (
                  <>
                    <SectionHeader
                      label="未暂存修改"
                      count={unstagedFiles.length}
                      actionIcon={<Plus className="size-3" aria-hidden="true" />}
                      actionTitle="全部暂存"
                      onAction={() => void handleStageAll()}
                    />
                    <ul className="space-y-0.5 p-0" role="list" aria-label="未暂存文件">
                      {unstagedFiles.map((c) => (
                        <FileRow
                          key={c.path}
                          change={c}
                          isActive={activeFileDiff?.path === c.path && !activeFileDiff.staged}
                          onOpen={handleRowOpen}
                          onToggle={handleRowToggle}
                        />
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {untrackedFiles.length > 0 && (
          <div>
            <TopSectionHeader
              label="未跟踪文件"
              count={untrackedFiles.length}
              collapsed={untrackedCollapsed}
              onToggleCollapse={() => setUntrackedCollapsed((v) => !v)}
            />
            {!untrackedCollapsed && (
              <ul className="space-y-0.5 p-0" role="list" aria-label="未跟踪文件">
                {untrackedFiles.map((c) => (
                  <FileRow
                    key={c.path}
                    change={c}
                    isActive={activeFileDiff?.path === c.path && !activeFileDiff.staged}
                    onOpen={handleRowOpen}
                    onToggle={handleRowToggle}
                  />
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <form
        className="shrink-0 space-y-2 border-t border-border-subtle bg-card p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!commitDisabled) void handleCommit();
        }}
      >
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>
            {nothingStaged ? "尚未暂存文件" : `将提交 ${stagedFiles.length} 个已暂存文件`}
          </span>
          <span className="hidden text-[10px] @md:inline">⌘/Ctrl + Enter</span>
        </div>

        <div className="relative">
          <label htmlFor={commitInputId} className="sr-only">
            提交信息
          </label>
          <Textarea
            id={commitInputId}
            value={commitMsg}
            onChange={(e) => {
              setCommitMsg(e.target.value);
              if (commitMsgError) setCommitMsgError(false);
            }}
            placeholder={nothingStaged ? "先暂存要提交的文件…" : "提交信息（首行写清变更摘要）…"}
            rows={3}
            aria-invalid={commitMsgError}
            aria-describedby={commitMsgError ? messageErrorId : undefined}
            className="min-h-20 max-h-36 resize-y pr-10 text-xs leading-5"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (!commitDisabled) e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="absolute right-1.5 top-1.5 text-primary hover:bg-primary-soft"
                onClick={() => void handleGenerateMsg()}
                disabled={generatingMsg || committing || nothingStaged}
                aria-label={generatingMsg ? "正在生成提交信息" : "用 AI 生成提交信息"}
              >
                {generatingMsg ? (
                  <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <Sparkles aria-hidden="true" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {nothingStaged ? "没有已暂存的变更" : "根据暂存差异生成提交信息"}
            </TooltipContent>
          </Tooltip>
        </div>

        {commitMsgError && (
          <p id={messageErrorId} className="text-xs text-destructive" role="alert">
            请输入提交信息
          </p>
        )}

        {commitError && (
          <div
            className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5"
            role="alert"
          >
            <p className="break-words text-xs leading-5 text-destructive">{commitError.message}</p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 text-[11px]"
                onClick={commitError.retry}
              >
                重试
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 text-[11px]"
                onClick={() => setCommitError(null)}
              >
                关闭
              </Button>
            </div>
          </div>
        )}

        <Button type="submit" size="sm" className="w-full" disabled={commitDisabled}>
          <GitCommit aria-hidden="true" />
          {committing
            ? "提交中…"
            : nothingStaged
              ? "暂存文件后可提交"
              : `提交 ${stagedFiles.length} 个文件`}
        </Button>
      </form>
    </div>
  );
}
