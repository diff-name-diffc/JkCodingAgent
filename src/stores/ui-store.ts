import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ModelCategory } from "../types";

export interface UIState {
  sidebarCollapsed: boolean;
  compactSidebarOpen: boolean;
  sidebarWidth: number;
  commandPaletteOpen: boolean;
  appSettingsOpen: boolean;
  appSettingsInitialTab: string;
  appSettingsProvidersCategory?: ModelCategory;

  toggleSidebar: () => void;
  setCompactSidebarOpen: (open: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  openAppSettings: (options?: { tab?: string; providersCategory?: ModelCategory }) => void;
  closeAppSettings: () => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      compactSidebarOpen: false,
      sidebarWidth: 264,
      commandPaletteOpen: false,
      appSettingsOpen: false,
      appSettingsInitialTab: "general",
      appSettingsProvidersCategory: undefined,

      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setCompactSidebarOpen: (open) => set({ compactSidebarOpen: open }),
      setSidebarWidth: (width) => set({ sidebarWidth: width }),
      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
      toggleCommandPalette: () => set((s) => ({ commandPaletteOpen: !s.commandPaletteOpen })),
      openAppSettings: (options) =>
        set({
          appSettingsOpen: true,
          appSettingsInitialTab: options?.tab ?? "general",
          appSettingsProvidersCategory: options?.providersCategory,
        }),
      closeAppSettings: () => set({ appSettingsOpen: false }),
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
