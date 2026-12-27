import { useState, useSyncExternalStore } from "react";
import { useSplitter } from "../../hooks/use-splitter";
import type { SessionController } from "../../hooks/use-session-queries";
import { useUIStore } from "../../stores/ui-store";
import { SessionPanel } from "../SessionPanel";
import { NavigationSheet } from "./NavigationSheet";

const media = window.matchMedia("(width < 52.5rem)");
function subscribe(onChange: () => void) {
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function useChatSidebar() {
  const compact = useSyncExternalStore(subscribe, () => media.matches);
  const collapsed = useUIStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useUIStore((state) => state.toggleSidebar);
  const [open, setOpen] = useState(false);
  return {
    compact,
    open,
    hidden: compact || collapsed,
    setOpen,
    toggle: compact ? () => setOpen((value) => !value) : toggleSidebar,
  };
}

export function ChatSidebar({
  sidebar,
  controller,
}: {
  sidebar: ReturnType<typeof useChatSidebar>;
  controller: SessionController;
}) {
  const { compact, hidden, open, toggle, setOpen } = sidebar;
  const panel = <SessionPanel controller={controller} onCollapse={toggle} />;
  if (compact)
    return (
      <NavigationSheet title="会话" open={open} onOpenChange={setOpen}>
        {panel}
      </NavigationSheet>
    );
  if (hidden) return null;
  return <ResizableSidebar>{panel}</ResizableSidebar>;
}

function ResizableSidebar({ children }: { children: React.ReactNode }) {
  const width = useUIStore((state) => state.sidebarWidth);
  const save = useUIStore((state) => state.setSidebarWidth);
  const bounds = () => ({ min: 200, max: Math.min(480, Math.floor(window.innerWidth * 0.4)) });
  const { value, separator } = useSplitter({
    orientation: "vertical",
    mode: "px",
    ariaLabel: "方向键调整侧边栏宽度，双击恢复默认",
    getValue: () => Math.min(width, bounds().max),
    getBounds: bounds,
    getDefaultValue: () => 264,
    onCommit: save,
  });
  return (
    <div
      className="relative max-w-2/5 shrink-0 border-r border-border-subtle"
      style={{ width: value }}
    >
      {children}
      <div
        {...separator}
        className="absolute inset-y-0 right-0 w-1.5 cursor-col-resize touch-none select-none hover:bg-primary/30 focus-visible:outline-2 focus-visible:outline-ring active:bg-primary/40"
      />
    </div>
  );
}
