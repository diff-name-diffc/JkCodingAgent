import { create } from "zustand";
import type { KernelUserInputOption } from "../types/kernel";

const APPROVAL_ALLOW_OPTION_ID = "option_2";

interface AutoApproveState {
  enabled: Record<string, boolean>;
  setEnabled: (threadId: string, enabled: boolean) => void;
  clear: (threadId: string) => void;
}

/** 免审开关只保存在内存：切会话保留，重启应用与删除会话时重置。 */
export const useAutoApproveStore = create<AutoApproveState>((set) => ({
  enabled: {},
  setEnabled: (threadId, enabled) =>
    set((state) => {
      if (!!state.enabled[threadId] === enabled) return state;
      const next = { ...state.enabled };
      if (enabled) next[threadId] = true;
      else delete next[threadId];
      return { enabled: next };
    }),
  clear: (threadId) =>
    set((state) => {
      if (!(threadId in state.enabled)) return state;
      const next = { ...state.enabled };
      delete next[threadId];
      return { enabled: next };
    }),
}));

export function useKernelAutoApprove(threadId: string): boolean {
  return useAutoApproveStore((state) => !!state.enabled[threadId]);
}

export function pickApprovalAllowOptionId(options: KernelUserInputOption[]): string {
  return (
    options.find((opt) => opt.id === APPROVAL_ALLOW_OPTION_ID)?.id ??
    options.find((opt) => opt.label.includes("允许") && !opt.label.includes("拒绝"))?.id ??
    APPROVAL_ALLOW_OPTION_ID
  );
}
