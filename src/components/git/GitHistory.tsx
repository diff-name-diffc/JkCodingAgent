import { useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { ArrowDownToLine, ArrowUpFromLine, RefreshCw } from "lucide-react";
import { useDebouncedValue } from "../../hooks/use-debounced-value";
import type { GitBranchInfo } from "../../types";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { SearchField } from "../ui/search-field";
import { VirtualList } from "../ui/virtual-list";
import { EmptyState } from "../ui/empty-state";
import { BranchPicker } from "./BranchPicker";
import { GitNotice } from "./GitNotice";
import {
  CommitDetailPanel,
  CommitRow,
  type GitCommit,
  type GitCommitFile,
} from "./GitHistoryParts";
import { gitKey, useGitMutation, useGitBranches } from "./use-git";

const PAGE_SIZE = 50;
interface Props {
  projectPath: string;
  activeCommitHash: string | null;
  onCommitSelect: (hash: string, message: string) => void;
  onFileClick: (hash: string, path: string, label: string) => void;
}

export function GitHistory({ projectPath, activeCommitHash, onCommitSelect, onFileClick }: Props) {
  const [selected, setSelected] = useState<GitBranchInfo>();
  const [term, setTerm] = useState("");
  const [dismissed, setDismissed] = useState<string | null>(null);
  const client = useQueryClient();
  const key = gitKey(projectPath);
  const branch = selected?.name ?? null;
  const search = useDebouncedValue(term.trim());
  const history = useInfiniteQuery({
    queryKey: [...key, "log", branch, search],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      invoke<GitCommit[]>("git_log", {
        projectPath,
        branch,
        search,
        skip: pageParam,
        limit: PAGE_SIZE,
      }),
    getNextPageParam: (last, _, skip) => (last.length === PAGE_SIZE ? skip + PAGE_SIZE : undefined),
    refetchOnMount: "always",
    retry: false,
  });
  const commits = [
    ...new Map(
      history.data?.pages.flatMap((page) => page.map((item) => [item.hash, item] as const)),
    ).values(),
  ];
  const selection =
    activeCommitHash === dismissed
      ? undefined
      : commits.find((commit) => commit.hash === activeCommitHash);
  const branches = useGitBranches(projectPath);
  const remote = branches.data?.find((b) =>
    selected ? b.name === selected.name && b.remote === selected.remote : b.current,
  );
  const detail = useQuery({
    queryKey: [...key, "commit", selection?.hash],
    queryFn: () =>
      invoke<GitCommitFile[]>("git_commit_files", { projectPath, commitHash: selection?.hash }),
    enabled: !!selection,
    retry: false,
  });
  const sync = useGitMutation(projectPath, (direction: "push" | "pull") =>
    direction === "pull"
      ? invoke<void>("git_pull", { projectPath })
      : invoke<void>("git_push", { projectPath, branch }),
  );
  const refresh = () => void client.invalidateQueries({ queryKey: key });
  const fetching = history.isFetching || branches.isFetching;
  const staleSearch = search !== term.trim();
  function selectBranch(next: GitBranchInfo) {
    setSelected(next.current ? undefined : next);
    setDismissed(activeCommitHash);
    if (!sync.isPending) sync.reset();
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 p-2">
        <BranchPicker projectPath={projectPath} browse={{ selected, select: selectBranch }} />
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => sync.mutate("pull")}
            disabled={sync.isPending || !!selected}
            title={selected ? "拉取只作用于当前工作分支" : "拉取远端更新"}
          >
            <ArrowDownToLine aria-hidden />
            {sync.isPending && sync.variables === "pull" ? "拉取中" : "拉取"}
            {!!remote?.behind && <span className="text-primary">{remote.behind}</span>}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => sync.mutate("push")}
            disabled={sync.isPending || !!selected?.remote}
            title={branch ? `推送 ${branch}` : "推送当前分支"}
          >
            <ArrowUpFromLine aria-hidden />
            {sync.isPending && sync.variables === "push" ? "推送中" : "推送"}
            {!!remote?.ahead && <span className="text-primary">{remote.ahead}</span>}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="ms-auto"
            onClick={refresh}
            aria-label="刷新提交历史"
            disabled={fetching || sync.isPending}
          >
            <RefreshCw className={cn(fetching && "motion-safe:animate-spin")} aria-hidden />
          </Button>
        </div>
        <SearchField
          value={term}
          onChange={(text) => {
            setTerm(text);
            setDismissed(activeCommitHash);
          }}
          placeholder="搜索提交信息"
        />
      </div>
      <GitNotice error={sync.error} />
      <GitNotice
        error={history.error ?? detail.error}
        retry={history.isFetchNextPageError ? () => void history.fetchNextPage() : refresh}
      />
      {history.isPending || staleSearch ? (
        <p className="p-4 text-xs text-muted-foreground" role="status">
          正在加载提交…
        </p>
      ) : (
        <VirtualList
          key={JSON.stringify([branch, search])}
          label="提交历史"
          rows={commits}
          rowKey={(commit) => commit.hash}
          className={cn(selection && "border-b border-border-subtle")}
          renderRow={(commit) => (
            <CommitRow
              commit={commit}
              isSelected={selection?.hash === commit.hash}
              isMainActive={activeCommitHash === commit.hash}
              onSelect={(item) => {
                setDismissed(null);
                onCommitSelect(item.hash, item.message);
              }}
            />
          )}
        >
          {!commits.length && !history.error && (
            <EmptyState title={search ? "没有匹配的提交" : "暂无提交"} className="py-6" />
          )}
          {history.hasNextPage && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-2 w-full"
              disabled={history.isFetching}
              onClick={() => void history.fetchNextPage()}
            >
              {history.isFetchingNextPage ? "加载中…" : "加载更多"}
            </Button>
          )}
        </VirtualList>
      )}
      {selection && detail.isPending && (
        <p role="status" className="p-3 text-xs text-muted-foreground">
          正在加载详情…
        </p>
      )}
      {selection && detail.data && (
        <CommitDetailPanel
          detail={selection}
          files={detail.data}
          onClose={() => setDismissed(activeCommitHash)}
          onFileClick={(path) =>
            onFileClick(selection.hash, path, `${path} @ ${selection.short_hash}`)
          }
        />
      )}
    </div>
  );
}
