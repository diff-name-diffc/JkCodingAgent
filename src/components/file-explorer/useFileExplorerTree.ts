import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCancellableInvoke } from "../../hooks/useCancellableInvoke";
import { isSameOrChildPath, replacePathPrefix } from "../../utils/filePaths";
import {
  findNode,
  flattenVisible,
  isSystemGroupNode,
  loadTreeNodes,
  updateNode,
  type FsEntry,
  type TreeNode,
} from "./tree";

/* 兜底轮询间隔：事件驱动刷新（mount / focus / visibility / 手动）为主，
   慢速轮询只保证 agent 外部写文件后列表 eventual 更新。 */
const IDLE_REFRESH_MS = 15000;

export function useFileExplorerTree({
  projectPath,
  active,
  onFileSelect,
}: {
  projectPath: string;
  active: boolean;
  onFileSelect: (path: string, name: string) => void;
}) {
  const [nodes, setNodes] = useState<TreeNode[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nodesRef = useRef<TreeNode[]>([]);
  const refreshIdRef = useRef(0);
  const { safeInvoke, isCancelled } = useCancellableInvoke();

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  const readEntries = useCallback(
    (path: string) => safeInvoke<FsEntry[]>("read_dir_entries", { path, projectPath }),
    [projectPath, safeInvoke],
  );

  const refresh = useCallback(
    async (showLoading = false) => {
      const refreshId = refreshIdRef.current + 1;
      refreshIdRef.current = refreshId;

      if (showLoading) {
        setLoading(true);
      }

      try {
        const nextNodes = await loadTreeNodes({
          path: projectPath,
          rootPath: projectPath,
          previousNodes: nodesRef.current,
          readEntries,
        });
        if (nextNodes === null || refreshId !== refreshIdRef.current) {
          return;
        }

        setError(null);
        if (nextNodes !== nodesRef.current) {
          setNodes(nextNodes);
        }

        setLoading(false);
      } catch (caught) {
        if (!isCancelled() && refreshId === refreshIdRef.current) {
          setError(caught instanceof Error ? caught.message : String(caught));
          setLoading(false);
        }
      }
    },
    [isCancelled, projectPath, readEntries],
  );

  useEffect(() => {
    if (!active) {
      return;
    }

    void refresh(true);
  }, [active, projectPath, refresh]);

  useEffect(() => {
    if (!active) {
      return;
    }

    const handleVisibilityRefresh = () => {
      if (document.visibilityState !== "visible") {
        return;
      }

      void refresh();
    };

    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") {
        return;
      }

      void refresh();
    }, IDLE_REFRESH_MS);

    window.addEventListener("focus", handleVisibilityRefresh);
    document.addEventListener("visibilitychange", handleVisibilityRefresh);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", handleVisibilityRefresh);
      document.removeEventListener("visibilitychange", handleVisibilityRefresh);
    };
  }, [active, refresh]);

  const flatNodes = useMemo(() => flattenVisible(nodes), [nodes]);

  const handleToggle = useCallback(
    (dirPath: string) => {
      const currentNode = findNode(nodesRef.current, dirPath);
      const shouldExpand = !currentNode?.expanded;

      setNodes((previousNodes) =>
        updateNode(previousNodes, dirPath, (node) => {
          const nextChildren = shouldExpand ? (node.children ?? []) : node.children;
          if (node.expanded === shouldExpand && node.children === nextChildren) {
            return node;
          }
          return { ...node, expanded: shouldExpand, children: nextChildren };
        }),
      );

      if (!shouldExpand) {
        return;
      }

      void (async () => {
        const currentChildren = findNode(nodesRef.current, dirPath)?.children ?? [];
        const nextChildren = await loadTreeNodes({
          path: dirPath,
          rootPath: projectPath,
          previousNodes: currentChildren,
          readEntries,
        });

        if (nextChildren === null) {
          return;
        }

        setNodes((previousNodes) =>
          updateNode(previousNodes, dirPath, (node) =>
            node.children === nextChildren ? node : { ...node, children: nextChildren },
          ),
        );
      })();
    },
    [projectPath, readEntries],
  );

  const handleSelect = useCallback(
    (node: TreeNode) => {
      // 系统分组是纯视觉容器（伪路径），不参与选中，避免变成 ⌘V 的非法落点。
      if (isSystemGroupNode(node)) {
        return;
      }

      setSelectedPath(node.path);
      // 目录只记录选中（作为粘贴落点）；点击展开/收起仍由 onNodeToggle 负责。
      if (!node.is_dir) {
        onFileSelect(node.path, node.name);
      }
    },
    [onFileSelect],
  );

  const updateSelectedPath = useCallback((currentPath: string, nextPath: string | null) => {
    setSelectedPath((previousPath) => {
      if (!previousPath || !isSameOrChildPath(currentPath, previousPath)) {
        return previousPath;
      }

      return nextPath ? replacePathPrefix(previousPath, currentPath, nextPath) : null;
    });
  }, []);

  const selectPath = useCallback((path: string) => {
    const node = findNode(nodesRef.current, path);
    if (!node || isSystemGroupNode(node)) return;
    setSelectedPath(path);
  }, []);

  return {
    scrollRef,
    error,
    selectPath,
    loading,
    flatNodes,
    selectedPath,
    refresh,
    handleToggle,
    handleSelect,
    updateSelectedPath,
  };
}
