import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import type { AgentToolInfo } from "../types";

/** 目录随桌面程序发布，作用域仅决定勾选状态。 */
export function useToolCatalog() {
  return useQuery({
    queryKey: ["agent-tools"],
    queryFn: () => invoke<AgentToolInfo[]>("aha_list_agent_tools"),
    staleTime: Infinity,
    retry: false,
  });
}
