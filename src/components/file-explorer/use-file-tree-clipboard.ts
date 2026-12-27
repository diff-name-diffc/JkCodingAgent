import { useCallback, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "../Toast";
import {
  describeCopiedEntries,
  describePastedEntries,
  resolvePasteDirectory,
  type ClipboardNodeRef,
} from "./file-clipboard-actions";

function resolveErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useFileTreeClipboard({
  projectPath,
  onRefresh,
}: {
  projectPath: string;
  /** 粘贴后刷新树，让新落盘的条目立即可见。 */
  onRefresh: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  // 并发守卫必须同步生效：同一 tick 内的两次触发（菜单 onSelect 与快捷键）
  // 都会读到提交前的旧 state，会并发执行两次 copy_fs_entry 落出多余副本。
  const pastingRef = useRef(false);

  const copyEntry = useCallback(
    async (node: ClipboardNodeRef | null) => {
      if (!node) {
        toast.error("请先选中要复制的文件");
        return;
      }

      try {
        await invoke<void>("clipboard_write_files", { path: node.path, projectPath });
        toast.success(describeCopiedEntries([node]));
      } catch (error) {
        console.error("复制文件到剪贴板失败:", error);
        toast.error(`复制失败：${resolveErrorMessage(error)}`);
      }
    },
    [projectPath],
  );

  const pasteInto = useCallback(
    async (target: ClipboardNodeRef | null) => {
      if (pastingRef.current) {
        return;
      }

      pastingRef.current = true;
      setBusy(true);
      try {
        const created = await invoke<string[]>("copy_fs_entry", {
          destinationDir: resolvePasteDirectory(target, projectPath),
          projectPath,
        });
        toast.success(describePastedEntries(created));
        await onRefresh();
      } catch (error) {
        console.error("粘贴剪贴板文件失败:", error);
        toast.error(`粘贴失败：${resolveErrorMessage(error)}`);
      } finally {
        pastingRef.current = false;
        setBusy(false);
      }
    },
    [onRefresh, projectPath],
  );

  return { busy, copyEntry, pasteInto };
}
