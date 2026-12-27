import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import type { McpStatus } from "../types";
import { toast } from "../components/Toast";

export function getMcpConnectionStatus(status: McpStatus | null, checking: boolean): string {
  return checking ? "checking" : (status?.aggregate ?? "not_configured");
}

export const MCP_STATUS_KEY = ["mcp-status"] as const;

/** 作用域内共用同一次探活。手动刷新绕开宿主缓存，失败信息回到同一份查询状态。 */
export function useMcpStatus(enabled: boolean, projectPath?: string) {
  const client = useQueryClient();
  const queryKey = [...MCP_STATUS_KEY, projectPath ?? null];
  const fetchStatus = (forceRefresh: boolean) =>
    invoke<McpStatus>("mcp_status", { projectPath, forceRefresh });
  const query = useQuery({ queryKey, enabled, retry: false, queryFn: () => fetchStatus(false) });
  async function refresh() {
    try {
      await client.fetchQuery({
        queryKey,
        staleTime: 0,
        retry: false,
        queryFn: () => fetchStatus(true),
      });
    } catch (error) {
      toast.error("检查 MCP 连接失败：" + String(error));
    }
  }
  return {
    status: query.data ?? null,
    checking: query.isFetching,
    loading: query.isLoading,
    error: query.error,
    refresh,
  };
}

export function useProjectMcpStatus(projectPath: string, enabled: boolean) {
  const client = useQueryClient();
  const status = useMcpStatus(enabled, projectPath);
  const toggle = useMutation({
    mutationFn: ({ serverName, enabled }: { serverName: string; enabled: boolean }) =>
      invoke<McpStatus>("mcp_project_set_server_enabled", { projectPath, serverName, enabled }),
    onSuccess: async (next) => {
      const queryKey = [...MCP_STATUS_KEY, projectPath];
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, next);
    },
    onError: (error) => toast.error("更新 MCP 服务器失败：" + String(error)),
  });
  return {
    ...status,
    saving: toggle.isPending,
    setServerEnabled: (serverName: string, enabled: boolean) =>
      toggle.mutate({ serverName, enabled }),
  };
}
