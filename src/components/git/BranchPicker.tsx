import { useState, memo } from "react";
import { Check, ChevronDown, GitBranch, Plus } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import type { GitBranchInfo } from "../../types";
import { cn } from "../../lib/cn";
import { isImeComposing } from "../../lib/keyboard-bindings";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "../ui/dialog";
import { EmptyState } from "../ui/empty-state";
import { Input } from "../ui/input";
import { SearchField } from "../ui/search-field";
import { VirtualList } from "../ui/virtual-list";
import { GitNotice } from "./GitNotice";
import { useGitBranches, useGitMutation } from "./use-git";

function keyOf(branch: GitBranchInfo) {
  return `${branch.remote ?? ""}:${branch.name}`;
}

const BranchRow = memo(function BranchRow({
  branch,
  selected,
  onChoose,
  disabled,
}: {
  branch: GitBranchInfo;
  selected: boolean;
  onChoose: (branch: GitBranchInfo) => void;
  disabled: boolean;
}) {
  return (
    <Button
      variant="ghost"
      disabled={disabled}
      className={cn("w-full justify-start text-xs", selected && "bg-primary-soft text-link")}
      aria-pressed={selected}
      onClick={() => onChoose(branch)}
    >
      <GitBranch aria-hidden />
      <span title={branch.name} className="min-w-0 flex-1 truncate text-left font-mono">
        {branch.name}
      </span>
      <span className="text-2xs text-muted-foreground">
        {branch.current ? "当前" : branch.remote ? "远程" : "本地"}
      </span>
      {selected && <Check aria-hidden />}
    </Button>
  );
});

interface PickerProps {
  projectPath: string;
  browse?: { selected?: GitBranchInfo; select: (branch: GitBranchInfo) => void };
}

export function BranchPicker({ projectPath, browse }: PickerProps) {
  const branches = useGitBranches(projectPath);
  const items = branches.data ?? [];
  const [open, setOpen] = useState(false);
  const selected = browse?.selected ?? items.find((b) => b.current);
  const title = browse ? "查看分支历史" : "切换分支";
  if (!items.length)
    return <GitNotice error={branches.error} retry={() => void branches.refetch()} />;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start"
        aria-label={`${title}，${selected?.name ?? "游离 HEAD"}`}
        onClick={() => {
          setOpen(true);
          void branches.refetch();
        }}
      >
        <GitBranch className="text-primary" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left font-mono">
          {selected?.name ?? "游离 HEAD"}
        </span>
        <ChevronDown aria-hidden />
      </Button>
      {open && (
        <BranchDialog
          projectPath={projectPath}
          branches={items}
          title={title}
          selected={selected}
          browse={browse}
          error={branches.error}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function BranchDialog({
  projectPath,
  branches,
  selected,
  title,
  browse,
  error,
  close,
}: PickerProps & {
  branches: GitBranchInfo[];
  selected?: GitBranchInfo;
  title: string;
  error: unknown;
  close: () => void;
}) {
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [base, setBase] = useState<GitBranchInfo>();
  const change = useGitMutation(
    projectPath,
    ({ branch, newName }: { branch: GitBranchInfo; newName?: string }) =>
      newName
        ? invoke<void>("git_create_branch", {
            projectPath,
            branchName: newName,
            fromBranch: branch.name,
          })
        : invoke<void>("git_checkout_branch", {
            projectPath,
            branchName: branch.name,
            isRemote: !!branch.remote,
          }),
  );
  const filtered = branches.filter((b) =>
    b.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const active = base ?? selected;
  function choose(branch: GitBranchInfo) {
    if (base) return setBase(branch);
    if (browse) browse.select(branch);
    else if (!branch.current) return change.mutate({ branch }, { onSuccess: close });
    close();
  }
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !change.isPending) close();
      }}
    >
      <DialogContent showCloseButton dismissible={!base} size="sm">
        <DialogHeader>
          <DialogTitle>{base ? "新建分支" : title}</DialogTitle>
          <DialogDescription>
            {base
              ? "选择基准分支，创建后自动切换。"
              : browse
                ? "仅筛选提交记录，工作区保持不变。"
                : "选择本地或远程分支切换工作区。"}
          </DialogDescription>
        </DialogHeader>
        <div className="p-3">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="搜索分支"
            onKeyDown={(event) => {
              if (!isImeComposing(event) && event.key === "ArrowDown") {
                event.preventDefault();
                event.currentTarget
                  .closest('[role="dialog"]')
                  ?.querySelector<HTMLButtonElement>("ul button")
                  ?.focus();
              }
            }}
          />
        </div>
        <VirtualList
          rows={filtered}
          rowKey={keyOf}
          label="分支"
          className="max-h-64 flex-auto"
          renderRow={(branch) => (
            <BranchRow
              branch={branch}
              selected={!!active && keyOf(branch) === keyOf(active)}
              disabled={change.isPending || !!error}
              onChoose={choose}
            />
          )}
        >
          {!filtered.length && <EmptyState title="没有匹配的分支" className="py-4" />}
        </VirtualList>
        <GitNotice error={error ?? change.error} />
        {!browse &&
          (base ? (
            <form
              className="space-y-3 border-t border-border-subtle p-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim() && !change.isPending && !error)
                  change.mutate({ branch: base, newName: name.trim() }, { onSuccess: close });
              }}
            >
              <label className="block text-xs font-medium">
                分支名
                <Input
                  required
                  autoFocus
                  className="mt-1.5 font-mono"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="feature/my-branch"
                  value={name}
                  disabled={change.isPending}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <p className="truncate text-xs text-muted-foreground" title={base.name}>
                基于 {base.name}
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  disabled={change.isPending}
                  onClick={() => {
                    change.reset();
                    setBase(undefined);
                  }}
                >
                  返回
                </Button>
                <Button type="submit" disabled={change.isPending || !name.trim() || !!error}>
                  {change.isPending ? "创建中…" : "创建并切换"}
                </Button>
              </div>
            </form>
          ) : (
            <DialogFooter>
              <Button
                variant="outline"
                disabled={change.isPending || !!error}
                onClick={() => {
                  change.reset();
                  setSearch("");
                  setBase(selected ?? branches[0]);
                }}
              >
                <Plus aria-hidden />
                新建分支
              </Button>
            </DialogFooter>
          ))}
      </DialogContent>
    </Dialog>
  );
}
