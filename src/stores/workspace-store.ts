import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  DEFAULT_WORKSPACE_PREFS,
  sanitizeWorkspacePrefs,
  type WorkspacePrefs,
} from "../components/project/workspace-prefs";

interface WorkspaceState {
  /** 每工作区布局偏好（持久化）。窄窗临时适配不得写入这里。 */
  prefsByWorkspace: Record<string, WorkspacePrefs>;
  setPrefs: (workspaceId: string, patch: Partial<WorkspacePrefs>) => void;
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set) => ({
      prefsByWorkspace: {},
      setPrefs: (workspaceId, patch) =>
        set((state) => {
          const current = sanitizeWorkspacePrefs(state.prefsByWorkspace[workspaceId]);
          return {
            prefsByWorkspace: {
              ...state.prefsByWorkspace,
              [workspaceId]: sanitizeWorkspacePrefs({ ...current, ...patch }),
            },
          };
        }),
    }),
    {
      name: "jkcodingagent.workspace.v1",
      partialize: (state) => ({ prefsByWorkspace: state.prefsByWorkspace }),
      merge: (persisted, current) => {
        const raw = (persisted as Partial<WorkspaceState> | undefined)?.prefsByWorkspace ?? {};
        const cleaned: Record<string, WorkspacePrefs> = {};
        for (const [id, value] of Object.entries(raw)) {
          cleaned[id] = sanitizeWorkspacePrefs(value);
        }
        return { ...current, prefsByWorkspace: cleaned };
      },
    },
  ),
);

/** 读取某工作区偏好（缺省返回默认值，组件侧无需判空）。 */
export function selectWorkspacePrefs(workspaceId: string) {
  return (state: WorkspaceState): WorkspacePrefs =>
    state.prefsByWorkspace[workspaceId] ?? DEFAULT_WORKSPACE_PREFS;
}
