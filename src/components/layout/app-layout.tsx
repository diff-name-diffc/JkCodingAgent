import * as React from "react";
import { useUIStore } from "../../stores/ui-store";
import { useSplitterKeyboard } from "../../hooks/use-splitter-keyboard";
import { cn } from "../../lib/cn";
import { SidebarLayoutOverrideContext } from "./sidebar-layout-context";

export interface AppLayoutProps {
  sidebar?: React.ReactNode;
  chatHeader?: React.ReactNode;
  children: React.ReactNode;
  chatFooter?: React.ReactNode;
  /** 多项目保活时把 DOM 查询限定在当前可见工作区内。 */
  containerRef?: React.Ref<HTMLDivElement>;
}

const SIDEBAR_DEFAULT = 264;
const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 480;
const COMPACT_SIDEBAR_MEDIA = "(width < 52.5rem)";

export function AppLayout({
  sidebar,
  chatHeader,
  children,
  chatFooter,
  containerRef,
}: AppLayoutProps) {
  const collapsed = useUIStore((s) => s.sidebarCollapsed);
  const compactSidebarOpen = useUIStore((s) => s.compactSidebarOpen);
  const setCompactSidebarOpen = useUIStore((s) => s.setCompactSidebarOpen);
  const sidebarWidth = useUIStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUIStore((s) => s.setSidebarWidth);
  const [dragWidth, setDragWidth] = React.useState<number | null>(null);
  const [isCompact, setIsCompact] = React.useState(
    () => window.matchMedia(COMPACT_SIDEBAR_MEDIA).matches,
  );
  const isDrawerOverlay = isCompact && compactSidebarOpen && Boolean(sidebar);
  const closeCompactDrawer = React.useCallback(
    () => setCompactSidebarOpen(false),
    [setCompactSidebarOpen],
  );

  React.useEffect(() => {
    const mql = window.matchMedia(COMPACT_SIDEBAR_MEDIA);
    const sync = () => {
      setIsCompact(mql.matches);
      setCompactSidebarOpen(false);
    };
    mql.addEventListener("change", sync);
    return () => mql.removeEventListener("change", sync);
  }, [setCompactSidebarOpen]);

  React.useEffect(() => {
    if (!isCompact) setCompactSidebarOpen(false);
  }, [isCompact, setCompactSidebarOpen]);

  React.useEffect(() => {
    if (!isDrawerOverlay) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      closeCompactDrawer();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDrawerOverlay, closeCompactDrawer]);

  const compactOverride = React.useMemo(
    () =>
      isCompact
        ? {
            collapsed: !compactSidebarOpen,
            onToggle: () => setCompactSidebarOpen(!compactSidebarOpen),
          }
        : null,
    [isCompact, compactSidebarOpen, setCompactSidebarOpen],
  );

  const splitterKeyboard = useSplitterKeyboard({
    orientation: "vertical",
    mode: "px",
    ariaLabel: "方向键调整侧边栏宽度，双击恢复默认",
    getValue: () => dragWidth ?? sidebarWidth,
    getBounds: () => ({ min: SIDEBAR_MIN, max: SIDEBAR_MAX }),
    getDefaultValue: () => SIDEBAR_DEFAULT,
    onCommit: setSidebarWidth,
  });

  const startSidebarResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = dragWidth ?? sidebarWidth;
    const latest = { current: startWidth };
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleMove = (e: PointerEvent) => {
      const next = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, startWidth + e.clientX - startX));
      latest.current = next;
      setDragWidth(next);
    };
    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setSidebarWidth(latest.current);
      setDragWidth(null);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  const handleDrawerClick = (event: React.MouseEvent<HTMLElement>) => {
    if (!isDrawerOverlay) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(
        '[data-sidebar-session-row="true"], button[aria-label="收起侧边栏"], button[aria-label="关闭文件侧栏"]',
      )
    ) {
      closeCompactDrawer();
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full min-w-0 flex-col overflow-hidden bg-background text-foreground"
    >
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        {isDrawerOverlay && (
          <div
            aria-hidden="true"
            onClick={closeCompactDrawer}
            className="absolute inset-0 z-sheet bg-overlay"
          />
        )}
        {sidebar && (
          <aside
            aria-label="会话侧边栏"
            style={isCompact || collapsed ? undefined : { width: dragWidth ?? sidebarWidth }}
            onClick={handleDrawerClick}
            className={cn(
              "relative flex h-full shrink-0 flex-col border-r border-border-subtle bg-sidebar",
              isDrawerOverlay
                ? "absolute inset-y-0 left-0 z-sheet-content w-drawer shadow-lg"
                : "z-20",
              !isDrawerOverlay && (isCompact || collapsed) && "w-14",
            )}
          >
            <SidebarLayoutOverrideContext.Provider value={compactOverride}>
              {sidebar}
            </SidebarLayoutOverrideContext.Provider>
            {!collapsed && !isCompact && (
              <div
                {...splitterKeyboard}
                data-dragging={dragWidth != null}
                onPointerDown={startSidebarResize}
                className="group absolute inset-y-0 right-0 z-30 w-2 cursor-col-resize touch-none focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring"
              >
                <span
                  aria-hidden="true"
                  className="mx-auto block h-full w-px bg-transparent transition-colors group-hover:bg-primary/50 group-data-[dragging=true]:bg-primary"
                />
              </div>
            )}
          </aside>
        )}

        <main
          inert={isDrawerOverlay}
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
        >
          {chatHeader && (
            <div className="sticky top-0 z-10 shrink-0 border-b border-border-subtle bg-background/95 backdrop-blur-sm">
              {chatHeader}
            </div>
          )}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {children}
          </div>
          {chatFooter && (
            <div className="relative z-10 shrink-0 bg-gradient-to-t from-background via-background to-transparent px-3 pb-3 pt-2 sm:px-6">
              {chatFooter}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
