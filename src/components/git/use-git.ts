import { invoke } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GitBranchInfo } from "../../types";

export const gitKey = (path: string) => ["git", path] as const;

export function useGitBranches(projectPath: string) {
  return useQuery({
    queryKey: [...gitKey(projectPath), "branches"],
    queryFn: () => invoke<GitBranchInfo[]>("git_list_branches", { projectPath }),
    refetchOnMount: "always",
    retry: false,
  });
}

// 同一仓库的写操作按发起顺序执行。仅刷新当前挂载的视图。
export function useGitMutation<T>(path: string, run: (args: T) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    mutationKey: gitKey(path),
    scope: { id: `git:${path}` },
    mutationFn: run,
    onSuccess: () => client.invalidateQueries({ queryKey: gitKey(path) }),
  });
}
