import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AlertCircle, FolderOpen, Loader2, RotateCcw } from "lucide-react";
import { toast } from "./Toast";
import { copyTextToClipboard } from "../lib/clipboard-fallback";
import { isSystemGroupNode, type TreeNode } from "./file-explorer/tree";
import {
  FileExplorerRenameDialog,
  type RenameTarget,
} from "./file-explorer/FileExplorerRenameDialog";
import { FileExplorerTreeItem } from "./file-explorer/FileExplorerTreeItem";
import { FileExplorerContextMenu } from "./file-explorer/FileExplorerContextMenu";
import { buildFileContextActionGroups } from "./file-explorer/fileContextActions";
import { useFileExplorerTree } from "./file-explorer/useFileExplorerTree";
import { useFileTreeClipboard } from "./file-explorer/use-file-tree-clipboard";
import { resolveClipboardShortcut } from "./file-explorer/file-clipboard-actions";
import { resolveTreeKeyTarget } from "./file-explorer/tree-keyboard";
import { isImeComposing } from "../lib/keyboard-bindings";
import { buildSiblingPath, getRelativePathDisplay, isSameOrChildPath } from "../utils/filePaths";
import { Button } from "./ui/button";

function resolveErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function FileExplorer({
  projectPath,
  onFileSelect,
  onFileRename,
  onFileDelete,
  openFilePaths = [],
  active = true,
  showToolbar = true,
  refreshSignal = 0,
}: {
  projectPath: string;
  onFileSelect: (path: string, name: string) => void;
  onFileRename?: (currentPath: string, nextPath: string) => void;
  onFileDelete?: (deletedPath: string) => void;
  openFilePaths?: string[];
  active?: boolean;
  showToolbar?: boolean;
  refreshSignal?: number;
}) {
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [renameSaving, setRenameSaving] = useState(false);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const {
    scrollRef,
    loading,
    error: treeError,
    flatNodes,
    selectedPath,
    selectPath,
    refresh,
    handleToggle,
    handleSelect,
    updateSelectedPath,
  } = useFileExplorerTree({ projectPath, active, onFileSelect });

  const selectedNode = useMemo(
    () => flatNodes.find((item) => item.node.path === selectedPath)?.node ?? null,
    [flatNodes, selectedPath],
  );

  const lastRefreshSignal = useRef(refreshSignal);
  useEffect(() => {
    if (refreshSignal === lastRefreshSignal.current) return;
    lastRefreshSignal.current = refreshSignal;
    void refresh();
  }, [refresh, refreshSignal]);

  const {
    busy: clipboardBusy,
    copyEntry,
    pasteInto,
  } = useFileTreeClipboard({
    projectPath,
    onRefresh: refresh,
  });

  const activateNode = useCallback(
    (node: TreeNode) => {
      handleSelect(node);
      if (node.is_dir || isSystemGroupNode(node)) handleToggle(node.path);
    },
    [handleSelect, handleToggle],
  );

  const virtualizer = useVirtualizer({
    count: flatNodes.length,
    getScrollElement: () => scrollRef.current,
    // 首帧估算，挂载后按控件令牌的实际高度（含触屏/字号缩放）校正。
    estimateSize: () => 28,
    overscan: 6,
  });

  useEffect(() => {
    setRenameTarget(null);
    setFocusedPath(null);
  }, [projectPath]);

  useEffect(() => {
    if (selectedPath) setFocusedPath(selectedPath);
  }, [selectedPath]);

  const focusRowAt = useCallback(
    (index: number) => {
      const entry = flatNodes[index];
      if (!entry) return;
      setFocusedPath(entry.node.path);
      selectPath(entry.node.path);
      virtualizer.scrollToIndex(index, { align: "auto" });
      const path = entry.node.path;
      window.requestAnimationFrame(() => rowRefs.current.get(path)?.focus({ preventScroll: true }));
    },
    [flatNodes, selectPath, virtualizer],
  );

  const handleTreeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || isImeComposing(event.nativeEvent)) return;
      const currentIndex = Math.max(
        0,
        flatNodes.findIndex((entry) => entry.node.path === (focusedPath ?? selectedPath)),
      );
      const currentEntry = flatNodes[currentIndex];

      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        if (!currentEntry || isSystemGroupNode(currentEntry.node)) return;
        event.preventDefault();
        const row = rowRefs.current.get(currentEntry.node.path);
        if (row) {
          const rect = row.getBoundingClientRect();
          row.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: rect.left + 24,
              clientY: Math.min(window.innerHeight - 16, rect.bottom),
            }),
          );
        }
        return;
      }

      if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        const target = resolveTreeKeyTarget(flatNodes, currentIndex, event.key);
        if (target) {
          event.preventDefault();
          if (target.toggle && currentEntry) handleToggle(currentEntry.node.path);
          if (target.index !== currentIndex) focusRowAt(target.index);
        }
        return;
      }

      if ((event.key === "Enter" || event.key === " ") && currentEntry) {
        event.preventDefault();
        activateNode(currentEntry.node);
        return;
      }

      const shortcut = resolveClipboardShortcut(event.nativeEvent);
      if (!shortcut) return;
      event.preventDefault();
      if (shortcut === "copy") void copyEntry(selectedNode);
      else void pasteInto(selectedNode);
    },
    [
      activateNode,
      copyEntry,
      flatNodes,
      focusedPath,
      handleToggle,
      focusRowAt,
      pasteInto,
      selectedNode,
      selectedPath,
    ],
  );

  const isPathOpenInEditor = useCallback(
    (path: string) => openFilePaths.some((openPath) => isSameOrChildPath(path, openPath)),
    [openFilePaths],
  );

  const confirmOpenFileMutation = useCallback(
    async (path: string, actionLabel: "重命名" | "删除") => {
      if (!isPathOpenInEditor(path)) return true;
      return confirm(
        `该项当前已在编辑器中打开，继续${actionLabel}会刷新相关标签页，未保存的内容可能丢失。确定继续吗？`,
        { title: `${actionLabel}已打开项`, kind: "warning" },
      );
    },
    [isPathOpenInEditor],
  );

  const copyPath = useCallback(async (path: string, withMentionPrefix: boolean) => {
    try {
      await copyTextToClipboard(withMentionPrefix ? `@${path}` : path);
    } catch (error) {
      console.error("复制路径失败:", error);
      toast.error(`复制路径失败：${resolveErrorMessage(error)}`);
    }
  }, []);

  const handleDelete = useCallback(
    async (node: TreeNode) => {
      const entryLabel = node.is_dir ? "目录" : "文件";
      const extraWarning = node.is_dir ? "\n目录下的内容也会被一并删除。" : "";
      if (!(await confirmOpenFileMutation(node.path, "删除"))) return;
      const confirmed = await confirm(
        `确定永久删除${entryLabel}“${node.name}”吗？${extraWarning}`,
        { title: `删除${entryLabel}`, kind: "warning" },
      );
      if (!confirmed) return;

      try {
        await invoke("delete_fs_entry", { path: node.path, projectPath });
        updateSelectedPath(node.path, null);
        onFileDelete?.(node.path);
        await refresh();
      } catch (error) {
        console.error("删除文件项失败:", error);
        toast.error(`删除失败：${resolveErrorMessage(error)}`);
      }
    },
    [confirmOpenFileMutation, onFileDelete, projectPath, refresh, updateSelectedPath],
  );

  const handleRename = useCallback(
    async (nextName: string) => {
      if (!renameTarget) return;
      const nextPath = buildSiblingPath(renameTarget.path, nextName);
      if (nextPath === renameTarget.path) {
        setRenameTarget(null);
        return;
      }
      if (!(await confirmOpenFileMutation(renameTarget.path, "重命名"))) return;

      setRenameSaving(true);
      try {
        await invoke("move_fs_entry", {
          sourcePath: renameTarget.path,
          destinationPath: nextPath,
          projectPath,
        });
        updateSelectedPath(renameTarget.path, nextPath);
        onFileRename?.(renameTarget.path, nextPath);
        setRenameTarget(null);
        await refresh();
      } catch (error) {
        console.error("重命名文件项失败:", error);
        toast.error(`重命名失败：${resolveErrorMessage(error)}`);
      } finally {
        setRenameSaving(false);
      }
    },
    [confirmOpenFileMutation, onFileRename, projectPath, refresh, renameTarget, updateSelectedPath],
  );

  const handleCopyPath = useCallback(
    (node: TreeNode) => void copyPath(node.path, false),
    [copyPath],
  );
  const handleCopyMentionPath = useCallback(
    (node: TreeNode) => void copyPath(node.path, true),
    [copyPath],
  );
  const handleRenameRequest = useCallback(
    (node: TreeNode) => setRenameTarget({ path: node.path, name: node.name, isDir: node.is_dir }),
    [],
  );

  const [menuTarget, setMenuTarget] = useState<TreeNode | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const handleMenuOpenChange = useCallback((nextOpen: boolean) => {
    setMenuOpen(nextOpen);
    if (!nextOpen) setMenuTarget(null);
  }, []);

  const handleTreeContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      const rowEl = (event.target as HTMLElement).closest("[data-row-path]");
      const path = rowEl?.getAttribute("data-row-path");
      const node = path ? flatNodes.find((item) => item.node.path === path)?.node : undefined;
      if (!node || isSystemGroupNode(node)) {
        event.preventDefault();
        return;
      }
      setMenuTarget(node);
      setMenuOpen(true);
    },
    [flatNodes],
  );

  const menuRelativePath = useMemo(
    () => (menuTarget ? getRelativePathDisplay(projectPath, menuTarget.path) : ""),
    [projectPath, menuTarget],
  );
  const menuGroups = useMemo(() => {
    if (!menuTarget) return [];
    return buildFileContextActionGroups({
      node: menuTarget,
      relativePath: menuRelativePath,
      onCopyPath: () => handleCopyPath(menuTarget),
      onCopyMentionPath: () => handleCopyMentionPath(menuTarget),
      onCopyEntry: () => copyEntry(menuTarget),
      onPasteEntry: () => pasteInto(menuTarget),
      onRename: () => handleRenameRequest(menuTarget),
      onDelete: () => handleDelete(menuTarget),
    });
  }, [
    menuTarget,
    menuRelativePath,
    handleCopyPath,
    handleCopyMentionPath,
    copyEntry,
    pasteInto,
    handleRenameRequest,
    handleDelete,
  ]);

  const hasFocusedInTree = flatNodes.some((entry) => entry.node.path === focusedPath);

  return (
    <div
      className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-sidebar"
      aria-busy={clipboardBusy || undefined}
    >
      {showToolbar && (
        <div className="flex h-control-lg pointer-coarse:h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-2.5 text-2xs text-muted-foreground">
          <span className="tabular-nums">{flatNodes.length} 个可见项</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => void refresh(true)}
            title="刷新文件树"
            aria-label="刷新文件树"
            disabled={loading}
          >
            <RotateCcw
              className={loading ? "animate-spin motion-reduce:animate-none" : ""}
              aria-hidden="true"
            />
          </Button>
        </div>
      )}

      {treeError && flatNodes.length > 0 && (
        <div
          className="flex items-center justify-between gap-2 border-b border-destructive/20 bg-destructive/5 px-2.5 py-1.5 text-2xs text-destructive"
          role="alert"
        >
          <span className="min-w-0 flex-1 truncate" title={treeError}>
            刷新失败，显示上次结果
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6 px-2 text-2xs"
            onClick={() => void refresh(true)}
          >
            重试
          </Button>
        </div>
      )}

      <FileExplorerContextMenu
        open={menuOpen}
        onOpenChange={handleMenuOpenChange}
        node={menuTarget}
        relativePath={menuRelativePath}
        groups={menuGroups}
      >
        <div
          ref={scrollRef}
          onKeyDown={handleTreeKeyDown}
          onContextMenu={handleTreeContextMenu}
          className="chat-scroll relative min-h-0 flex-1 select-none overflow-auto"
        >
          {loading && flatNodes.length === 0 ? (
            <div
              className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground"
              role="status"
            >
              <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
              正在读取目录…
            </div>
          ) : flatNodes.length === 0 && treeError ? (
            <div className="flex flex-col items-center gap-3 px-4 py-10 text-center" role="alert">
              <AlertCircle className="size-5 text-destructive" aria-hidden="true" />
              <p className="break-words text-xs leading-5 text-foreground">{treeError}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => void refresh(true)}>
                重新加载
              </Button>
            </div>
          ) : flatNodes.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-xs text-muted-foreground">
              <FolderOpen className="size-5 text-muted-foreground/70" aria-hidden="true" />
              <span>空目录</span>
            </div>
          ) : (
            <div
              role="tree"
              aria-label="文件"
              className="relative w-full"
              style={{ height: virtualizer.getTotalSize() }}
            >
              {virtualizer.getVirtualItems().map((virtualRow) => {
                const { node, depth } = flatNodes[virtualRow.index];
                const rowTabIndex =
                  focusedPath === node.path || (!hasFocusedInTree && virtualRow.index === 0)
                    ? 0
                    : -1;
                return (
                  <div
                    key={node.path}
                    data-index={virtualRow.index}
                    ref={(element) => {
                      virtualizer.measureElement(element);
                      if (element) rowRefs.current.set(node.path, element);
                      else rowRefs.current.delete(node.path);
                    }}
                    data-row-path={node.path}
                    role="treeitem"
                    aria-level={depth + 1}
                    aria-selected={isSystemGroupNode(node) ? undefined : node.path === selectedPath}
                    aria-expanded={node.is_dir ? node.expanded : undefined}
                    tabIndex={rowTabIndex}
                    className="group absolute left-0 top-0 h-control-sm pointer-coarse:h-control-touch w-full rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    style={{ transform: `translateY(${virtualRow.start}px)` }}
                    onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true });
                      setFocusedPath(node.path);
                      activateNode(node);
                    }}
                  >
                    <FileExplorerTreeItem
                      node={node}
                      depth={depth}
                      selected={!isSystemGroupNode(node) && node.path === selectedPath}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </FileExplorerContextMenu>

      <FileExplorerRenameDialog
        projectPath={projectPath}
        target={renameTarget}
        saving={renameSaving}
        onClose={() => {
          if (!renameSaving) setRenameTarget(null);
        }}
        onSubmit={handleRename}
      />
    </div>
  );
}
