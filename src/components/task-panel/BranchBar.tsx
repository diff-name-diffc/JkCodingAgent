import { useState, useMemo, useEffect, useCallback, useId, useRef } from "react";
import { Search, Plus, ChevronDown, X, Check, GitBranch, GitFork, Tag } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import * as Popover from "@radix-ui/react-popover";
import type { GitBranchInfo } from "../../types/infrastructure";
import { isImeComposing } from "../../lib/keyboard-bindings";
import { moveListFocus } from "../../lib/list-focus";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";

function branchKey(branch: GitBranchInfo) {
  return `${branch.remote ?? "local"}:${branch.name}`;
}

function BranchDialog({
  projectPath,
  branches,
  onClose,
  onCreated,
}: {
  projectPath: string;
  branches: GitBranchInfo[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const currentBranch = branches.find((b) => b.current);
  const [branchName, setBranchName] = useState("");
  const [fromKey, setFromKey] = useState(() => branchKey(currentBranch ?? branches[0]));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const baseId = useId();
  const errorId = useId();

  const localBranches = useMemo(() => branches.filter((b) => b.remote === null), [branches]);
  const remoteBranches = useMemo(() => branches.filter((b) => b.remote !== null), [branches]);
  const selectedBranch =
    branches.find((b) => branchKey(b) === fromKey) ?? currentBranch ?? branches[0];

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = branchName.trim();
    if (!name) {
      setError("请输入分支名称");
      inputRef.current?.focus();
      return;
    }
    setLoading(true);
    setError("");
    try {
      await invoke("git_create_branch", {
        projectPath,
        branchName: name,
        fromBranch: selectedBranch?.name ?? "",
      });
      onCreated();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !loading) onClose();
      }}
    >
      <DialogContent
        showCloseButton
        className="w-[min(440px,calc(100vw-2rem))]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GitBranch className="size-4 text-primary" aria-hidden="true" />
              新建分支
            </DialogTitle>
            <DialogDescription>基于已有分支创建并切换到新的本地分支。</DialogDescription>
          </DialogHeader>

          <div className="space-y-4 px-5 py-4">
            <div className="space-y-1.5">
              <label
                htmlFor={nameId}
                className="flex items-center gap-1.5 text-xs font-medium text-foreground"
              >
                <Tag className="size-3.5 text-muted-foreground" aria-hidden="true" />
                分支名
              </label>
              <Input
                id={nameId}
                ref={inputRef}
                required
                className="font-mono text-xs"
                placeholder="feature/my-branch"
                value={branchName}
                onChange={(e) => {
                  setBranchName(e.target.value);
                  if (error) setError("");
                }}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? errorId : undefined}
                autoComplete="off"
                spellCheck={false}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={baseId}
                className="flex items-center gap-1.5 text-xs font-medium text-foreground"
              >
                <GitFork className="size-3.5 text-muted-foreground" aria-hidden="true" />
                基于分支
              </label>
              <Select value={fromKey} onValueChange={setFromKey}>
                <SelectTrigger id={baseId} className="font-mono text-xs">
                  <SelectValue placeholder="选择分支…" />
                </SelectTrigger>
                <SelectContent>
                  {localBranches.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>本地分支</SelectLabel>
                      {localBranches.map((b) => (
                        <SelectItem
                          key={branchKey(b)}
                          value={branchKey(b)}
                          className="font-mono text-xs"
                        >
                          {b.name}
                          {b.current ? "（当前）" : ""}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                  {remoteBranches.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>远程分支</SelectLabel>
                      {remoteBranches.map((b) => (
                        <SelectItem
                          key={branchKey(b)}
                          value={branchKey(b)}
                          className="font-mono text-xs"
                        >
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
            </div>

            {error && (
              <p
                id={errorId}
                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive"
                role="alert"
              >
                {error}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={loading}>
              取消
            </Button>
            <Button type="submit" size="sm" disabled={loading}>
              {loading ? "创建中…" : "创建并切换"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function BranchBar({ projectPath }: { projectPath: string }) {
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [showDialog, setShowDialog] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [switching, setSwitching] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const openingDialogRef = useRef(false);

  const fetchBranches = useCallback(async () => {
    try {
      const result = await invoke<GitBranchInfo[]>("git_list_branches", { projectPath });
      setBranches(result);
    } catch {
      // Non-git directories or unavailable git simply hide the branch switcher.
    }
  }, [projectPath]);

  useEffect(() => {
    void fetchBranches();
  }, [fetchBranches]);

  useEffect(() => {
    const onFocus = () => void fetchBranches();
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(fetchBranches, 10_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [fetchBranches]);

  const currentBranch = branches.find((b) => b.current);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branches.filter((b) => !q || b.name.toLowerCase().includes(q));
  }, [branches, search]);

  const localBranches = filtered.filter((b) => b.remote === null);
  const remoteGroups = useMemo(() => {
    const groups: Record<string, GitBranchInfo[]> = {};
    for (const branch of filtered) {
      if (branch.remote === null) continue;
      (groups[branch.remote] ??= []).push(branch);
    }
    return groups;
  }, [filtered]);

  const handleSwitch = async (branch: GitBranchInfo) => {
    if (branch.current || switching) return;
    setSwitching(branch.name);
    setSwitchError("");
    try {
      await invoke("git_checkout_branch", {
        projectPath,
        branchName: branch.name,
        isRemote: branch.remote !== null,
      });
      await fetchBranches();
      setPickerOpen(false);
      setSearch("");
    } catch (e) {
      setSwitchError(String(e));
    } finally {
      setSwitching(null);
    }
  };

  if (branches.length === 0) return null;

  const renderBranchButton = (b: GitBranchInfo) => (
    <button
      key={branchKey(b)}
      className={cn(
        "flex min-h-8 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-ring disabled:cursor-not-allowed",
        b.current && "bg-primary-subtle text-primary font-medium",
        switching && switching !== b.name && "opacity-55",
      )}
      onClick={() => void handleSwitch(b)}
      disabled={Boolean(switching)}
      type="button"
    >
      <GitBranch className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={b.name}>
        {b.name}
      </span>
      {b.current && <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
      {switching === b.name && <span className="text-[11px] text-muted-foreground">…</span>}
    </button>
  );

  return (
    <>
      <Popover.Root
        open={pickerOpen}
        onOpenChange={(open) => {
          setPickerOpen(open);
          if (!open) {
            setSearch("");
            setSwitchError("");
          }
        }}
      >
        <Popover.Trigger asChild>
          <button
            className="group flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-xs text-foreground-secondary transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted data-[state=open]:text-foreground"
            title="切换分支"
            type="button"
            aria-label={`当前分支 ${currentBranch?.name ?? "游离 HEAD"}，点击切换`}
          >
            <GitBranch className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
              {currentBranch?.name ?? "游离 HEAD"}
            </span>
            <ChevronDown
              className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
              aria-hidden="true"
            />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            role="dialog"
            aria-label="切换分支"
            className="z-[300] w-72 rounded-lg border border-border bg-popover p-0 text-popover-foreground shadow-md animate-fade-in"
            sideOffset={6}
            align="start"
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              searchRef.current?.focus();
            }}
            onCloseAutoFocus={(e) => {
              if (openingDialogRef.current) {
                e.preventDefault();
                openingDialogRef.current = false;
              }
            }}
          >
            <div className="relative flex items-center border-b border-border-subtle px-3 transition-colors focus-within:border-primary">
              <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                ref={searchRef}
                aria-label="搜索分支"
                className="h-9 min-w-0 flex-1 bg-transparent px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground"
                placeholder="搜索分支…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (isImeComposing(e)) return;
                  if (
                    e.key === "ArrowDown" &&
                    moveListFocus(listRef.current, "ArrowDown", { selector: "button" })
                  ) {
                    e.preventDefault();
                  }
                }}
              />
              {search && (
                <button
                  className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => setSearch("")}
                  type="button"
                  aria-label="清除分支搜索"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              )}
            </div>

            <div
              ref={listRef}
              className="chat-scroll max-h-64 overflow-y-auto p-1.5"
              onKeyDown={(e) => {
                if (isImeComposing(e) || !["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
                  return;
                if (moveListFocus(listRef.current, e.key, { selector: "button", wrap: false })) {
                  e.preventDefault();
                }
              }}
            >
              {localBranches.length > 0 && (
                <div role="group" aria-label="本地分支">
                  <div className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                    本地
                  </div>
                  {localBranches.map(renderBranchButton)}
                </div>
              )}
              {Object.entries(remoteGroups).map(([remote, list]) => (
                <div
                  key={remote}
                  role="group"
                  aria-label={`远程 ${remote}`}
                  className="mt-1 border-t border-border-subtle pt-1"
                >
                  <div className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                    {remote}
                  </div>
                  {list.map(renderBranchButton)}
                </div>
              ))}
              {localBranches.length === 0 && Object.keys(remoteGroups).length === 0 && (
                <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                  没有找到分支
                </div>
              )}
            </div>

            {switchError && (
              <div
                className="border-t border-destructive/20 bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive"
                role="alert"
              >
                {switchError}
              </div>
            )}

            <div className="border-t border-border-subtle p-1.5">
              <button
                className="flex min-h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-xs font-medium text-primary transition-colors hover:bg-primary-subtle focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-ring"
                onClick={() => {
                  openingDialogRef.current = true;
                  setPickerOpen(false);
                  setSearch("");
                  setShowDialog(true);
                }}
                type="button"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                新建分支…
              </button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {showDialog && (
        <BranchDialog
          projectPath={projectPath}
          branches={branches}
          onClose={() => setShowDialog(false)}
          onCreated={() => {
            void fetchBranches();
            setShowDialog(false);
          }}
        />
      )}
    </>
  );
}
