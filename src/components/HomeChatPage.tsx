import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { useDockedPanel } from "../hooks/use-docked-panel";
import { useOpenBrowserLink } from "../hooks/use-open-browser-link";
import { useSessions } from "../hooks/use-session-queries";
import { PanelLeftOpen } from "lucide-react";
import { ChatCommands } from "./chat/command-palette";
import { CategoryPickerState } from "./chat/category-picker-state";
import { ChatSidebar, useChatSidebar } from "./layout/ChatSidebar";
import { Button } from "./ui/button";
import { cn } from "../lib/cn";
import { extractMcpToolNames, trimMcpStatusToTools } from "../lib/mcp-category-tools";
import { useAhaSettings } from "./settings/use-aha-settings";
import { MarkdownLinkProvider } from "./markdown/MarkdownLinkContext";
import { Conversation } from "./chat/Conversation";
import { useUIStore } from "../stores/ui-store";
import { useMcpStatus } from "../hooks/use-mcp-status";

const SessionFilesDialog = lazy(() => import("./SessionFilesDialog"));
const McpStatusDialog = lazy(() =>
  import("./McpStatusDialog").then((module) => ({ default: module.McpStatusDialog })),
);
const BrowserPanel = lazy(() =>
  import("./browser/BrowserPanel").then((module) => ({ default: module.BrowserPanel })),
);
function ChatPaneFallback({ label = "加载中..." }: { label?: string }) {
  return (
    <div
      className="flex flex-1 items-center justify-center bg-background text-xs text-muted-foreground"
      role="status"
    >
      {label}
    </div>
  );
}

export function HomeChatPage() {
  const filesId = useUIStore((s) => s.sessionFilesId);
  const container = useRef<HTMLDivElement>(null);
  const sidebar = useChatSidebar();
  const [showMcpStatus, setShowMcpStatus] = useState(false);
  const [showBrowserPanel, setShowBrowserPanel] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { setOpen } = sidebar;
  const navigate = useCallback(() => {
    setOpen(false);
    setShowBrowserPanel(false);
    setShowMcpStatus(false);
  }, [setOpen]);
  const controller = useSessions(undefined, navigate);
  const { active, creating, start } = controller;
  const activeSessionId = active?.id ?? null;
  const { settings, chatCategoryConfigs, updateChatCategoryConfigs } = useAhaSettings();
  const category = chatCategoryConfigs.find((item) => item.categoryId === active?.category);
  const allowed = category?.allowedTools ?? settings?.chat.allowedTools;
  const names = useMemo(() => extractMcpToolNames(allowed ?? []), [allowed]);
  const mcp = useMcpStatus(!!active);
  const status = useMemo(() => trimMcpStatusToTools(mcp.status, names), [mcp.status, names]);
  const expand = sidebar.hidden && (
    <Button
      variant="ghost"
      size="icon"
      aria-label="展开侧边栏"
      title="展开侧边栏"
      onClick={sidebar.toggle}
    >
      <PanelLeftOpen />
    </Button>
  );
  const content = useRef<HTMLDivElement>(null);
  const browser = useDockedPanel("browser", content);
  const fullBrowser = showBrowserPanel && !!activeSessionId && (browser.compact || expanded);
  const handleOpenMarkdownLink = useOpenBrowserLink(
    activeSessionId,
    useCallback(() => setShowBrowserPanel(true), []),
  );
  return (
    <div
      ref={container}
      className="relative flex h-full w-full min-w-0 flex-1 overflow-hidden bg-background/50"
    >
      <ChatCommands
        controller={controller}
        container={container}
        onToggleSidebar={sidebar.toggle}
        onShowConversation={navigate}
      />
      <ChatSidebar sidebar={sidebar} controller={controller} />
      <div ref={content} className="relative flex min-w-0 grow">
        <main
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
            fullBrowser && "hidden",
          )}
        >
          {active ? (
            <MarkdownLinkProvider onOpenUrl={handleOpenMarkdownLink}>
              <Conversation
                key={active.id}
                leading={expand}
                session={active}
                categoryName={category?.categoryName}
                mcp={{ ...mcp, status, onOpen: () => setShowMcpStatus(true) }}
              />
            </MarkdownLinkProvider>
          ) : (
            <>
              {expand && <div className="px-3 pt-2">{expand}</div>}
              <CategoryPickerState onPick={start} creating={creating} />
            </>
          )}
        </main>
        {showBrowserPanel && activeSessionId && (
          <div
            className={cn(
              "relative flex min-w-0 shrink-0 overflow-hidden bg-card",
              fullBrowser ? "w-full" : "border-l border-border-subtle",
            )}
            style={fullBrowser ? undefined : { width: browser.width }}
          >
            {!fullBrowser && (
              <div
                {...browser.separator}
                className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none select-none hover:bg-primary/30 focus-visible:outline-2 focus-visible:outline-ring active:bg-primary/40"
              />
            )}
            <Suspense fallback={<ChatPaneFallback label="浏览器加载中..." />}>
              <BrowserPanel
                key={activeSessionId}
                sessionId={activeSessionId}
                active
                expanded={expanded}
                onToggleExpanded={
                  browser.compact ? undefined : () => setExpanded((value) => !value)
                }
                onClose={() => setShowBrowserPanel(false)}
              />
            </Suspense>
          </div>
        )}
      </div>
      {filesId && (
        <Suspense fallback={null}>
          <SessionFilesDialog
            key={filesId}
            sessionId={filesId}
            title={controller.sessions.find((s) => s.id === filesId)?.title}
          />
        </Suspense>
      )}
      {showMcpStatus && active && (
        <Suspense fallback={null}>
          <McpStatusDialog
            connection={mcp}
            categoryName={category?.categoryName}
            categoryId={category?.categoryId}
            categoryAllowedTools={allowed ?? []}
            onCategoryAllowedToolsChange={
              category
                ? (next) => {
                    const targetId = category.categoryId;
                    updateChatCategoryConfigs((rows) =>
                      rows.map((row) =>
                        row.categoryId === targetId ? { ...row, allowedTools: next } : row,
                      ),
                    );
                  }
                : undefined
            }
            onClose={() => setShowMcpStatus(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
