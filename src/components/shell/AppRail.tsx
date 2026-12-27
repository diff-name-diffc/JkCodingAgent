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
      className="flex h-full w-rail shrink-0 select-none flex-col items-center gap-4 bg-navigation px-1 py-4 text-primary-foreground sm:px-2 short-height:gap-2 short-height:py-2"
      aria-label="应用导航"
    >
      <img
        src="/app-logo.png"
        alt=""
        className="size-control-lg shrink-0 rounded-xl object-cover"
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
              "flex h-14 w-full shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg text-2xs leading-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-border",
              key === space
                ? "bg-primary-soft font-semibold text-primary-hover"
                : "text-primary-foreground/85 hover:bg-primary-foreground/10 hover:text-primary-foreground",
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
        className="flex h-14 w-full shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg text-2xs leading-none text-primary-foreground/85 hover:bg-primary-foreground/10 hover:text-primary-foreground focus-visible:outline-2 focus-visible:outline-primary-border"
      >
        <Settings className="size-icon-lg" strokeWidth={1.8} aria-hidden />
        设置
      </button>
    </aside>
  );
}
