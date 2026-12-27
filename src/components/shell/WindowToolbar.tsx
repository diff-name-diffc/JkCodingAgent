import { ChevronRight, FolderOpen, Moon, Sun } from "lucide-react";
import type { Project } from "../../types";
import { persistThemePreference } from "../../lib/theme";
import { useIsDarkTheme } from "../../hooks/useIsDarkTheme";
import { Button } from "../ui/button";
import { useAhaSettingsStore } from "../settings/use-aha-settings";
import type { HomeSpace } from "./AppRail";

const SPACE_LABELS: Record<HomeSpace, string> = {
  chat: "聊天",
  projects: "项目",
  architecture: "架构设计",
};

export function WindowToolbar({
  activeProject,
  homeView,
  onOpenProject,
}: {
  activeProject: Project | null;
  homeView: HomeSpace;
  onOpenProject: () => void;
}) {
  const dark = useIsDarkTheme();
  const { settings, updateSettings } = useAhaSettingsStore();
  const nextThemeLabel = dark ? "切换为浅色主题" : "切换为深色主题";

  const toggleTheme = () => {
    const next = dark ? "light" : "dark";
    persistThemePreference(next);
    if (settings) {
      updateSettings((prev) => ({ ...prev, theme: next }), "theme");
    }
  };

  return (
    <header className="relative z-40 h-window-toolbar shrink-0 select-none border-b border-border-subtle bg-sidebar text-xs text-muted-foreground">
      <div data-tauri-drag-region className="absolute inset-0" aria-hidden="true" />
      <div className="pointer-events-none relative z-10 flex h-full items-center justify-between pl-20 pr-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-semibold text-foreground max-sm:hidden">
            JKCodingAgent
          </span>
          <ChevronRight className="size-3 shrink-0 max-sm:hidden" aria-hidden="true" />
          <span className="truncate">
            {activeProject ? activeProject.name : SPACE_LABELS[homeView]}
          </span>
        </div>
        <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
          <Button variant="ghost" size="sm" className="px-2" onClick={onOpenProject}>
            <FolderOpen className="size-3.5" aria-hidden="true" />
            <span>打开项目</span>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={nextThemeLabel}
            title={nextThemeLabel}
            onClick={toggleTheme}
          >
            {dark ? (
              <Sun className="size-3.5" aria-hidden="true" />
            ) : (
              <Moon className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>
    </header>
  );
}
