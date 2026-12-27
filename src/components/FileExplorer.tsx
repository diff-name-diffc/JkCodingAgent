import { useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Ellipsis, FolderOpen, RotateCcw } from "lucide-react";
import { toast } from "./Toast";
import { FileExplorerRenameDialog } from "./file-explorer/FileExplorerRenameDialog";
import { FileExplorerTreeItem } from "./file-explorer/FileExplorerTreeItem";
import { FileExplorerContextMenu } from "./file-explorer/FileExplorerContextMenu";
import { useFileExplorerTree } from "./file-explorer/useFileExplorerTree";
import { useFileTreeClipboard } from "./file-explorer/use-file-tree-clipboard";
import { resolveClipboardShortcut } from "./file-explorer/file-clipboard-actions";
import { resolveTreeKeyTarget } from "./file-explorer/tree-keyboard";
import type { TreeNode } from "./file-explorer/tree";
import { readSpacing } from "../lib/design-tokens";
import { isImeComposing } from "../lib/keyboard-bindings";
import { getRelativePathDisplay, isSameOrChildPath, replacePathPrefix } from "../utils/filePaths";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";

interface Props {
  projectPath: string;
  onFileSelect: (path: string, name: string) => void;
  onFileRename?: (currentPath: string, nextPath: string) => void;
  onFileDelete?: (deletedPath: string) => void;
  openFilePaths?: string[];
  active?: boolean;
}

function showMenu(target: HTMLElement) {
  const box = target.getBoundingClientRect();
  target.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: box.right,
      clientY: box.bottom,
    }),
  );
}

export function FileExplorer({
  projectPath,
  onFileSelect,
  onFileRename,
  onFileDelete,
  openFilePaths = [],
  active = true,
}: Props) {
  const [rename, setRename] = useState<TreeNode | null>(null);
  const [selected, select] = useState<string | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const { rows, error, loading, refresh, toggle, rebase } = useFileExplorerTree(
    projectPath,
    active,
  );
  const { busy, copyEntry, pasteInto } = useFileTreeClipboard({ projectPath, onRefresh: refresh });
  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => readSpacing() * 8,
    getItemKey: (index) => rows[index].node.path,
    overscan: 6,
  });
  const visible = list.getVirtualItems();
  const hasTabStop = visible.some(({ index }) => rows[index].node.path === selected);

  function activate(node: TreeNode) {
    select(node.path);
    if (node.is_dir) toggle(node.path);
    else onFileSelect(node.path, node.name);
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || isImeComposing(event.nativeEvent)) return;
    const el = (event.target as HTMLElement).closest<HTMLElement>("[data-index]");
    const index = el ? Number(el.dataset.index) : -1;
    const node = rows[index]?.node;
    const shortcut = resolveClipboardShortcut(event.nativeEvent);
    if (shortcut) {
      event.preventDefault();
      if (shortcut === "copy") void copyEntry(node ?? null);
      else void pasteInto(node ?? null);
      return;
    }
    if (!node || !el) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      showMenu(el);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      activate(node);
      return;
    }
    const next = resolveTreeKeyTarget(rows, index, event.key);
    if (!next) return;
    event.preventDefault();
    if (next.toggle) toggle(node.path);
    if (next.index === index) return;
    list.scrollToIndex(next.index, { align: "auto" });
    requestAnimationFrame(() =>
      scroll.current
        ?.querySelector<HTMLElement>(`[data-index="${next.index}"]`)
        ?.focus({ preventScroll: true }),
    );
  }

  function openWarning(path: string) {
    return openFilePaths.some((item) => isSameOrChildPath(path, item))
      ? "\n相关文件已在编辑器中打开，未保存的修改可能丢失。"
      : "";
  }

  async function remove(node: TreeNode) {
    try {
      const kind = node.is_dir ? "目录及其中所有内容" : "文件";
      const ok = await confirm(`永久删除「${node.name}」${kind}？${openWarning(node.path)}`, {
        title: "确认删除",
        kind: "warning",
        okLabel: "删除",
        cancelLabel: "取消",
      });
      if (!ok) return;
      await invoke<void>("delete_fs_entry", { path: node.path, projectPath });
      rebase(node.path, null);
      select((path) => (path && isSameOrChildPath(node.path, path) ? null : path));
      onFileDelete?.(node.path);
      await refresh();
    } catch (reason) {
      toast.error("删除失败：" + String(reason));
    }
  }

  async function submitRename(nextPath: string) {
    if (!rename) return;
    const warning = openWarning(rename.path);
    if (
      warning &&
      !(await confirm(`继续重命名「${rename.name}」？${warning}`, { kind: "warning" }))
    )
      return;
    await invoke<void>("move_fs_entry", {
      projectPath,
      sourcePath: rename.path,
      destinationPath: nextPath,
    });
    rebase(rename.path, nextPath);
    select((path) => path && replacePathPrefix(path, rename.path, nextPath));
    onFileRename?.(rename.path, nextPath);
    setRename(null);
    await refresh();
  }

  return (
    <div
      className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-sidebar"
      aria-busy={busy || loading}
    >
      <header className="flex h-control-lg shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3 text-xs text-muted-foreground pointer-coarse:h-12">
        <span>{loading ? "正在读取…" : `${rows.length} 个可见项`}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="刷新文件树"
          title="刷新文件树"
          onClick={() => void refresh()}
          disabled={loading}
        >
          <RotateCcw className={loading ? "motion-safe:animate-spin" : undefined} aria-hidden />
        </Button>
      </header>
      {error && (
        <p role="alert" className="break-all px-3 py-2 text-xs text-destructive">
          {String(error)}
        </p>
      )}
      <div
        className="chat-scroll relative min-h-0 flex-1 select-none overflow-auto p-1.5"
        ref={scroll}
        onKeyDown={keyDown}
        tabIndex={rows.length ? undefined : 0}
      >
        {rows.length ? (
          <div
            role="tree"
            aria-label="文件树"
            className="relative w-full"
            style={{ height: list.getTotalSize() }}
          >
            {visible.map(({ index, start }) => {
              const { node, depth } = rows[index];
              const chosen = node.path === selected;
              return (
                <FileExplorerContextMenu
                  key={node.path}
                  node={node}
                  relativePath={getRelativePathDisplay(projectPath, node.path)}
                  copy={() => void copyEntry(node)}
                  paste={() => void pasteInto(node)}
                  rename={() => setRename(node)}
                  remove={() => void remove(node)}
                >
                  <div
                    ref={list.measureElement}
                    data-index={index}
                    data-row-path={node.path}
                    role="treeitem"
                    aria-label={node.name}
                    aria-level={depth + 1}
                    aria-selected={chosen}
                    aria-expanded={node.is_dir ? node.expanded : undefined}
                    tabIndex={chosen || (!hasTabStop && index === visible[0].index) ? 0 : -1}
                    className="group absolute left-0 top-0 flex h-control-md w-full items-center rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:h-control-touch"
                    style={{ transform: `translateY(${start}px)` }}
                    onFocus={() => select(node.path)}
                    onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true });
                      activate(node);
                    }}
                  >
                    <FileExplorerTreeItem node={node} depth={depth} selected={chosen} />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      tabIndex={-1}
                      className="shrink-0 text-muted-foreground"
                      aria-label={`文件操作 ${node.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        showMenu(e.currentTarget);
                      }}
                    >
                      <Ellipsis aria-hidden />
                    </Button>
                  </div>
                </FileExplorerContextMenu>
              );
            })}
          </div>
        ) : (
          !loading &&
          !error && (
            <EmptyState icon={<FolderOpen />} title="目录为空" description="可在这里粘贴文件" />
          )
        )}
      </div>
      {rename && (
        <FileExplorerRenameDialog
          projectPath={projectPath}
          target={rename}
          onClose={() => setRename(null)}
          onSubmit={submitRename}
        />
      )}
    </div>
  );
}
