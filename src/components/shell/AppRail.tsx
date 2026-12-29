import { FolderKanban, MessagesSquare, Settings, Workflow } from "lucide-react";
import { cn } from "../../lib/cn";
import { useUIStore } from "../../stores/ui-store";

import type { HomeSpace } from "./navigation";

const ENTRIES = [
  { key: "chat", label: "聊天", icon: MessagesSquare },
  { key: "projects", label: "项目", icon: FolderKanban },
  { key: "architecture", label: "架构", icon: Workflow },
] as const;

export function AppRail({
  space,
  onNavigate,
}: {
  space: HomeSpace;
  onNavigate: (space: HomeSpace) => void;
}) {
  const openSettings = useUIStore((s) => s.openAppSettings);
  return (
    <aside
      className="flex h-full w-rail shrink-0 select-none flex-col items-center gap-4 border-r border-sidebar-border bg-navigation backdrop-blur-glass backdrop-saturate-150 px-1 py-4 text-foreground-secondary sm:px-2 short-height:gap-2 short-height:py-2"
      aria-label="应用导航"
    >
      <img
        src="/app-logo.png"
        alt=""
        className="size-control-lg shrink-0 rounded-xl object-cover shadow-xs ring-1 ring-border-subtle"
      />
      <nav
        className="chat-scroll flex min-h-0 w-full flex-1 flex-col gap-2 overflow-y-auto"
        aria-label="主导航"
      >
        {ENTRIES.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            aria-label={key === "architecture" ? "架构设计" : label}
            aria-current={key === space ? "page" : undefined}
            onClick={() => onNavigate(key)}
            className={cn(
              "flex h-14 w-full shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg border text-2xs leading-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              key === space
                ? "border-primary-border bg-primary-soft font-semibold text-link shadow-xs"
                : "border-transparent text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
            )}
          >
            <Icon className="size-icon-lg" strokeWidth={1.8} aria-hidden />
            {label}
          </button>
        ))}
      </nav>
      <button
        type="button"
        aria-label="设置"
        onClick={() => openSettings()}
        className="flex h-14 w-full shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg border border-transparent text-2xs leading-none text-foreground-secondary hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Settings className="size-icon-lg" strokeWidth={1.8} aria-hidden />
        设置
      </button>
    </aside>
  );
}
