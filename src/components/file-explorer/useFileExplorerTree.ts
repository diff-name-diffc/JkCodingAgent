import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useQueries, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { missingDirectory, updatePaths, visibleTree, type FsEntry } from "./tree";

const treeKey = (projectPath: string) => ["file-tree", projectPath] as const;

// 各目录独立缓存。刷新只替换该目录的文件列表，不回写选择和展开状态。
export function useFileExplorerTree(projectPath: string, active: boolean) {
  const client = useQueryClient();
  const [expanded, setExpanded] = useState<string[]>([]);
  const paths = useMemo(() => [projectPath, ...expanded], [projectPath, expanded]);
  const combine = useCallback(
    (queries: UseQueryResult<FsEntry[]>[]) => {
      const directories = new Map(paths.map((path, i) => [path, queries[i].data]));
      const removed = paths.find(
        (path, i) => i > 0 && queries[i].isError && missingDirectory(path, directories),
      );
      return {
        removed,
        rows: visibleTree(projectPath, directories),
        loading: queries.some((q) => q.isFetching),
        error: queries.find((q) => q.isError)?.error ?? null,
      };
    },
    [paths, projectPath],
  );
  const result = useQueries({
    queries: paths.map((path) => ({
      queryKey: [...treeKey(projectPath), path],
      queryFn: () => invoke<FsEntry[]>("read_dir_entries", { path, projectPath }),
      enabled: active,
      staleTime: 0,
      refetchInterval: 15_000,
      refetchOnWindowFocus: true,
      retry: false,
    })),
    combine,
  });

  const { removed } = result;
  useEffect(() => {
    if (removed) setExpanded((dirs) => updatePaths(dirs, removed, null));
  }, [removed]);

  function toggle(path: string) {
    setExpanded((dirs) => (dirs.includes(path) ? updatePaths(dirs, path, null) : [...dirs, path]));
  }
  function rebase(from: string, to: string | null) {
    setExpanded((dirs) => updatePaths(dirs, from, to));
  }
  const refresh = useCallback(
    () => client.invalidateQueries({ queryKey: treeKey(projectPath) }),
    [client, projectPath],
  );

  useEffect(() => {
    if (!active) return;
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [active, refresh]);

  return { ...result, toggle, rebase, refresh };
}
