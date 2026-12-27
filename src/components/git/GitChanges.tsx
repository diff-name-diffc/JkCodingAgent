import { useState, type Dispatch, type SetStateAction } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useIsMutating, useMutation, useQuery } from "@tanstack/react-query";
import {
  ChevronRight,
  GitCommit,
  GitPullRequest,
  Minus,
  Plus,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { fileName } from "../../utils/filePaths";
import { isImeComposing } from "../../lib/keyboard-bindings";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/empty-state";
import { Textarea } from "../ui/textarea";
import { VirtualList } from "../ui/virtual-list";
import { changeRows, type GitFileChange, type SectionName } from "./changes";
import { GitNotice } from "./GitNotice";
import { GitFileRow } from "./GitFileRow";
import { gitKey, useGitMutation } from "./use-git";

interface Props {
  projectPath: string;
  message: string;
  setMessage: Dispatch<SetStateAction<string>>;
  activeFileDiff: { path: string; staged: boolean } | null;
  onFileSelect: (path: string, staged: boolean, label: string) => void;
}

export function GitChanges({
  projectPath,
  activeFileDiff,
  onFileSelect,
  message,
  setMessage,
}: Props) {
  const [collapsed, setCollapsed] = useState<Set<SectionName>>(new Set());
  const busy = useIsMutating({ mutationKey: gitKey(projectPath) }) > 0;
  const status = useQuery({
    queryKey: [...gitKey(projectPath), "status"],
    queryFn: () => invoke<GitFileChange[]>("git_status", { projectPath }),
    refetchOnMount: "always",
    retry: false,
  });
  const { rows, staged, total } = changeRows(status.data ?? [], collapsed);
  const write = useGitMutation(projectPath, async (action: GitFileChange[] | string) => {
    if (typeof action === "string") {
      await invoke<void>("git_commit", { projectPath, message: action });
      // 侧栏可能已收起。成功后只清除本次已提交的草稿。
      setMessage((draft) => (draft.trim() === action ? "" : draft));
      return;
    }
    await invoke<void>("git_stage", {
      projectPath,
      files: action.map((f) => f.path),
      unstage: action[0].staged,
    });
  });
  const generate = useMutation({
    mutationKey: gitKey(projectPath),
    mutationFn: () => invoke<string>("generate_commit_message", { projectPath }),
    onSuccess: (generated) => setMessage((draft) => (draft === message ? generated : draft)),
  });
  const disabled = busy || status.isFetching || !!status.error;
  function stage(files: GitFileChange[]) {
    generate.reset();
    write.mutate(files);
  }
  function toggle(label: SectionName) {
    const next = new Set(collapsed);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    setCollapsed(next);
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground">
        <span>{status.isPending ? "正在检查变更…" : total ? `${total} 个文件变更` : "工作区"}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="刷新变更列表"
          onClick={() => void status.refetch()}
          disabled={busy || status.isFetching}
        >
          <RefreshCw className={cn(status.isFetching && "motion-safe:animate-spin")} aria-hidden />
        </Button>
      </div>
      <GitNotice error={status.error} retry={() => void status.refetch()} />
      <GitNotice error={write.error ?? generate.error} />
      <VirtualList
        rows={rows}
        label="工作区变更"
        rowKey={(r) => ("files" in r ? r.label : `${r.staged}:${r.path}`)}
        renderRow={(row) => {
          if ("files" in row) {
            const { label, files } = row;
            const unstage = label === "已暂存";
            const action = unstage ? "取消全部暂存" : `暂存全部${label}文件`;
            return (
              <div className="mt-1 flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-w-0 flex-1 justify-start px-2"
                  aria-expanded={!collapsed.has(label)}
                  onClick={() => toggle(label)}
                >
                  <ChevronRight className={cn(!collapsed.has(label) && "rotate-90")} aria-hidden />
                  {label}
                  <span className="text-2xs tabular-nums text-muted-foreground">
                    {files.length}
                  </span>
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={action}
                  title={action}
                  disabled={disabled}
                  onClick={() => stage(files)}
                >
                  {unstage ? <Minus aria-hidden /> : <Plus aria-hidden />}
                </Button>
              </div>
            );
          }
          const suffix = row.staged ? "已暂存" : row.status === "?" ? "未跟踪" : "未暂存";
          const label = `${row.staged ? "取消暂存" : "暂存"} ${fileName(row.path)}`;
          return (
            <GitFileRow
              file={row}
              active={row.path === activeFileDiff?.path && row.staged === activeFileDiff.staged}
              onOpen={() =>
                onFileSelect(row.path, row.staged, `${fileName(row.path)}（${suffix}）`)
              }
            >
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={label}
                title={label}
                onClick={() => stage([row])}
              >
                {row.staged ? <Minus aria-hidden /> : <Plus aria-hidden />}
              </Button>
            </GitFileRow>
          );
        }}
      >
        {!total && status.isSuccess && (
          <EmptyState icon={<GitPullRequest />} title="工作区干净" description="当前没有文件变更" />
        )}
      </VirtualList>
      <form
        className="shrink-0 space-y-2 border-t border-border-subtle bg-card p-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && staged && message.trim()) {
            generate.reset();
            write.mutate(message.trim());
          }
        }}
      >
        <Textarea
          aria-label="提交信息"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          readOnly={busy}
          placeholder={staged ? "填写提交信息" : "先暂存要提交的文件"}
          rows={3}
          className="min-h-16 max-h-36 resize-y text-xs"
          onKeyDown={(event) => {
            if (isImeComposing(event)) return;
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || !staged}
            aria-label="用 AI 生成提交信息"
            onClick={() => {
              write.reset();
              generate.mutate();
            }}
          >
            <Sparkles aria-hidden />
            {generate.isPending ? "生成中…" : "生成信息"}
          </Button>
          <Button
            size="sm"
            type="submit"
            className="grow"
            disabled={disabled || !staged || !message.trim()}
            title="提交已暂存文件（⌘/Ctrl + Enter）"
          >
            <GitCommit aria-hidden />
            {write.isPending && typeof write.variables === "string"
              ? "提交中…"
              : staged
                ? `提交 ${staged} 项`
                : "提交"}
          </Button>
        </div>
      </form>
    </div>
  );
}
