import { Layers, MessageCircle, Settings, Workflow } from "lucide-react";
import { cn } from "../../lib/cn";
import { useUIStore } from "../../stores/ui-store";
import appLogo from "../../assets/app-logo.png";

export type HomeSpace = "chat" | "projects" | "architecture";
export type AppRailSpace = HomeSpace | "project";

interface AppRailProps {
  space: AppRailSpace;
  onSpaceChange?: (space: HomeSpace) => void;
  onNavigateHome?: (space: HomeSpace) => void;
}

const ENTRIES: {
  key: HomeSpace;
  label: string;
  shortLabel: string;
  icon: typeof MessageCircle;
}[] = [
  { key: "chat", label: "聊天", shortLabel: "聊天", icon: MessageCircle },
  { key: "projects", label: "项目", shortLabel: "项目", icon: Layers },
  { key: "architecture", label: "架构设计", shortLabel: "架构", icon: Workflow },
];

export function AppRail({ space, onSpaceChange, onNavigateHome }: AppRailProps) {
  const activeKey: HomeSpace = space === "project" ? "projects" : space;
  const openAppSettings = useUIStore((s) => s.openAppSettings);
  const handle = (key: HomeSpace) => {
    if (space === "project") onNavigateHome?.(key);
    else onSpaceChange?.(key);
  };

  return (
    <aside
      className="flex h-full w-[72px] shrink-0 flex-col border-r border-border-subtle bg-sidebar"
      aria-label="应用导航"
    >
      <div className="flex h-16 shrink-0 items-center justify-center">
        <img
          src={appLogo}
          alt="JKCodingAgent"
          width={32}
          height={32}
          className="size-8 rounded-lg border border-border-subtle object-cover shadow-xs"
        />
      </div>

      <nav className="flex-1 px-2" aria-label="主导航">
        <ul className="space-y-1">
          {ENTRIES.map(({ key, label, shortLabel, icon: Icon }) => {
            const active = activeKey === key;
            return (
              <li key={key}>
                <button
                  type="button"
                  className={cn(
                    "flex h-14 w-full flex-col items-center justify-center gap-1.5 rounded-lg text-[11px] font-medium leading-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    active
                      ? "bg-primary-soft text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                  onClick={() => handle(key)}
                  aria-label={label}
                  aria-current={active ? "page" : undefined}
                >
                  <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
                  <span>{shortLabel}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="border-t border-border-subtle p-2">
        <button
          type="button"
          className="flex h-12 w-full flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={() => openAppSettings()}
        >
          <Settings size={18} strokeWidth={1.8} aria-hidden="true" />
          <span>设置</span>
        </button>
      </div>
    </aside>
  );
}
