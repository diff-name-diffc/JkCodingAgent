import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ModelCategory } from "../types";

export type SettingsPage =
  | { tab: "providers"; providersCategory?: ModelCategory }
  | { tab: "tools"; scope?: "chat" | "project" | "timeouts" }
  | { tab: "ssh" | "mcp" | "kernel" };

interface UIState {
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  commandScope: string | null;
  showCommands: (scope: string | null) => void;
  settingsPage: SettingsPage | null;
  sessionFilesId: string | null;
  showSessionFiles: (sessionId: string | null) => void;

  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  openAppSettings: (page?: SettingsPage) => void;
  closeAppSettings: () => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      sidebarWidth: 264,
      settingsPage: null,
      commandScope: null,
      showCommands: (commandScope) => set({ commandScope }),
      sessionFilesId: null,
      showSessionFiles: (sessionFilesId) => set({ sessionFilesId }),

      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setSidebarWidth: (width) => set({ sidebarWidth: width }),
      openAppSettings: (settingsPage = { tab: "providers" }) => set({ settingsPage }),
      closeAppSettings: () => set({ settingsPage: null }),
    }),
    {
      name: "jkcodingagent:ui",
      partialize: (s) => ({
        sidebarCollapsed: s.sidebarCollapsed,
        sidebarWidth: s.sidebarWidth,
      }),
    },
  ),
);
