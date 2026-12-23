import { useState, useEffect, useCallback, useId } from "react";
import { useCancellableInvoke } from "../hooks/useCancellableInvoke";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  GitBranch as GitBranchIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import {
  CommitDetailPanel,
  CommitRow,
  type GitCommit,
  type GitCommitDetail,
} from "./git/GitHistoryParts";
import type { GitBranchInfo } from "../types";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Badge } from "./ui/badge";
import { cn } from "../lib/cn";

interface GitRemoteCounts {
  ahead: number;
  behind: number;
  branch: string;
}

const HISTORY_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 200;

export function GitHistory({
  projectPath,
  onCommitSelect,
  onFileClick,
  activeCommitHash = null,
}: {
  projectPath: string;
  onCommitSelect: (hash: string, message: string) => void;
  onFileClick?: (hash: string, filePath: string, label: string) => void;
  activeCommitHash?: string | null;
}) {
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const [remoteCounts, setRemoteCounts] = useState<GitRemoteCounts>({
    ahead: 0,
    behind: 0,
    branch: "",
  });
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [selectedBranch, setSelectedBranch] = useState<string | null>(null);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<GitCommitDetail | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<{ message: string; retry: () => void } | null>(null);
  const [pushing, setPushing] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [nextSkip, setNextSkip] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const searchId = useId();

  const { safeInvoke, isCancelled } = useCancellableInvoke();

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadBranches = useCallback(async () => {
    try {
      const list = await safeInvoke<GitBranchInfo[]>("git_list_branches", { projectPath });
      if (list === null) return;
      setBranches(list);
      setSelectedBranch((prev) => prev ?? list.find((b) => b.current)?.name ?? "");
    } catch {
      setSelectedBranch((prev) => prev ?? "");
    }
  }, [projectPath, safeInvoke]);

  const refresh = useCallback(
    async (query = searchQuery, branch = selectedBranch) => {
      setLoading(true);
      setError(null);
      const activeBranch = branch || null;
      try {
        const [log, remote] = await Promise.all([
          safeInvoke<GitCommit[]>("git_log", {
            projectPath,
            limit: HISTORY_PAGE_SIZE,
            search: query,
            branch: activeBranch,
            skip: 0,
          }),
          safeInvoke<GitRemoteCounts>("git_remote_counts", {
            projectPath,
            branch: activeBranch,
          }).catch(() => ({ ahead: 0, behind: 0, branch: "" })),
        ]);
        if (log === null) return;
        setCommits(log);
        setNextSkip(HISTORY_PAGE_SIZE);
        setHasMore(log.length === HISTORY_PAGE_SIZE);
        setRemoteCounts(remote ?? { ahead: 0, behind: 0, branch: "" });
      } catch (e) {
        if (!isCancelled())
          setError({ message: String(e), retry: () => void refresh(query, branch) });
      } finally {
        if (!isCancelled()) setLoading(false);
      }
    },
    [projectPath, searchQuery, selectedBranch, safeInvoke, isCancelled],
  );

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || selectedBranch === null) return;
    setLoadingMore(true);
    setError(null);
    try {
      const log = await safeInvoke<GitCommit[]>("git_log", {
        projectPath,
        limit: HISTORY_PAGE_SIZE,
        search: searchQuery,
        branch: selectedBranch || null,
        skip: nextSkip,
      });
      if (log === null) return;
      setCommits((prev) => {
        const seen = new Set(prev.map((c) => c.hash));
        const appended = log.filter((c) => !seen.has(c.hash));
        return appended.length > 0 ? [...prev, ...appended] : prev;
      });
      setNextSkip((s) => s + HISTORY_PAGE_SIZE);
      setHasMore(log.length === HISTORY_PAGE_SIZE);
    } catch (e) {
      if (!isCancelled()) setError({ message: String(e), retry: () => void loadMore() });
    } finally {
      if (!isCancelled()) setLoadingMore(false);
    }
  }, [
    projectPath,
    searchQuery,
    selectedBranch,
    nextSkip,
    hasMore,
    loadingMore,
    safeInvoke,
    isCancelled,
  ]);

  useEffect(() => {
    setSelectedBranch(null);
    setSelectedHash(null);
    setSelectedDetail(null);
    setSearchInput("");
    setSearchQuery("");
    void loadBranches();
  }, [projectPath, loadBranches]);

  useEffect(() => {
    if (selectedBranch !== null) void refresh();
  }, [refresh, selectedBranch]);

  const handleSelectCommit = useCallback(
    async (commit: GitCommit) => {
      setSelectedHash(commit.hash);
      onCommitSelect(commit.hash, commit.message);
      setLoadingDetail(true);
      try {
        const detail = await safeInvoke<GitCommitDetail>("git_commit_detail", {
          projectPath,
          commitHash: commit.hash,
        });
        if (detail === null) return;
        setSelectedDetail(detail);
      } catch {
        if (!isCancelled()) setSelectedDetail(null);
      } finally {
        if (!isCancelled()) setLoadingDetail(false);
      }
    },
    [projectPath, onCommitSelect, safeInvoke, isCancelled],
  );

  const handleCloseDetail = useCallback(() => {
    setSelectedHash(null);
    setSelectedDetail(null);
  }, []);

  const handlePull = async () => {
    setPulling(true);
    setError(null);
    try {
      await safeInvoke("git_pull", { projectPath });
      if (!isCancelled()) await refresh();
    } catch (e) {
      if (!isCancelled()) setError({ message: String(e), retry: () => void handlePull() });
    } finally {
      if (!isCancelled()) setPulling(false);
    }
  };

  const handlePush = async () => {
    setPushing(true);
    setError(null);
    try {
      await safeInvoke("git_push", { projectPath, branch: selectedBranch || null });
      if (!isCancelled()) {
        await refresh();
        await loadBranches();
      }
    } catch (e) {
      if (!isCancelled()) setError({ message: String(e), retry: () => void handlePush() });
    } finally {
      if (!isCancelled()) setPushing(false);
    }
  };

  const syncing = pulling || pushing;

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className="space-y-2 px-2.5 pb-2.5 pt-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => void handlePull()}
            disabled={syncing}
            title="拉取远端更新"
          >
            {pulling ? (
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            ) : (
              <ArrowDownToLine className="size-3" aria-hidden="true" />
            )}
            {pulling ? "拉取中" : "拉取"}
            {remoteCounts.behind > 0 && (
              <Badge variant="primary" className="px-1.5 py-0 text-[10px] tabular-nums">
                {remoteCounts.behind}
              </Badge>
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => void handlePush()}
            disabled={syncing}
            title="推送到远端"
          >
            {pushing ? (
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            ) : (
              <ArrowUpFromLine className="size-3" aria-hidden="true" />
            )}
            {pushing ? "推送中" : "推送"}
            {remoteCounts.ahead > 0 && (
              <Badge variant="primary" className="px-1.5 py-0 text-[10px] tabular-nums">
                {remoteCounts.ahead}
              </Badge>
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="ml-auto"
            aria-label="刷新提交历史"
            title="刷新提交历史"
            onClick={() => void refresh()}
            disabled={loading || syncing}
          >
            <RefreshCw
              className={loading ? "animate-spin motion-reduce:animate-none" : ""}
              aria-hidden="true"
            />
          </Button>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="group flex h-8 w-full items-center gap-2 rounded-md px-2 text-xs text-foreground-secondary transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted"
            >
              <GitBranchIcon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-left font-mono text-[11px]">
                {selectedBranch || "选择分支"}
              </span>
              <ChevronDown
                className="size-3 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
                aria-hidden="true"
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="max-h-64 overflow-y-auto w-[var(--radix-dropdown-menu-trigger-width)]"
          >
            <DropdownMenuRadioGroup
              value={selectedBranch ?? ""}
              onValueChange={(value) => setSelectedBranch(value)}
            >
              {branches.map((b) => (
                <DropdownMenuRadioItem key={`${b.remote ?? "local"}:${b.name}`} value={b.name}>
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{b.name}</span>
                  {b.current && (
                    <Badge variant="neutral" className="px-1 text-[10px]">
                      当前
                    </Badge>
                  )}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="relative flex items-center">
          <label htmlFor={searchId} className="sr-only">
            搜索提交
          </label>
          <Search
            className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id={searchId}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜索提交信息或作者"
            className="h-8 pl-8 pr-8 text-xs"
          />
          {searchInput && (
            <button
              type="button"
              aria-label="清除历史搜索"
              onClick={() => setSearchInput("")}
              className="absolute right-1 flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          className="mx-2 mb-2 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive"
          role="alert"
        >
          <span className="min-w-0 flex-1 break-words leading-5">{error.message}</span>
          <button
            type="button"
            onClick={error.retry}
            className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-ring"
            aria-label="重试该操作"
            title="重试"
          >
            <RotateCcw className="size-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setError(null)}
            className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-ring"
            aria-label="关闭错误提示"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </div>
      )}

      <ul
        className={cn(
          "chat-scroll min-h-0 overflow-y-auto py-1",
          selectedDetail ? "max-h-[45%] shrink-0 border-b border-border-subtle" : "flex-1",
        )}
        role="list"
        aria-label="提交历史"
        aria-busy={loading}
      >
        {loading && commits.length === 0 && (
          <li className="py-10 text-center text-xs text-muted-foreground" role="status">
            正在加载提交…
          </li>
        )}
        {commits.map((commit) => (
          <CommitRow
            key={commit.hash}
            commit={commit}
            isSelected={commit.hash === selectedHash}
            isMainActive={commit.hash === activeCommitHash}
            onSelect={handleSelectCommit}
          />
        ))}
        {hasMore && (
          <li className="p-2 text-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => void loadMore()}
              disabled={loadingMore}
            >
              {loadingMore && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
              {loadingMore ? "加载中…" : "加载更多提交"}
            </Button>
          </li>
        )}
        {!loading && commits.length === 0 && (
          <li className="py-10 text-center text-xs text-muted-foreground">
            {searchQuery ? "没有匹配的提交" : "没有找到提交记录"}
          </li>
        )}
      </ul>

      {selectedDetail && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <CommitDetailPanel
            detail={selectedDetail}
            loading={loadingDetail}
            onClose={handleCloseDetail}
            onFileClick={
              onFileClick
                ? (path) =>
                    onFileClick(selectedDetail.hash, path, `${path} @ ${selectedDetail.short_hash}`)
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
