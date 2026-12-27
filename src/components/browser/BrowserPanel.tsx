import { useRef } from "react";
import { BrowserAddressBar } from "./BrowserAddressBar";
import { BrowserLogPane } from "./BrowserLogPane";
import { BrowserPanelHeader } from "./BrowserPanelHeader";
import { BrowserStage } from "./BrowserStage";
import { useBrowserPanelCommands } from "./useBrowserPanelCommands";
import { useBrowserPanelSession } from "./useBrowserPanelSession";

const BROWSER_STATE_LABELS: Record<string, string> = {
  closed: "未启动",
  starting: "启动中",
  ready: "就绪",
  stopping: "正在停止",
};

export interface BrowserPanelProps {
  sessionId: string | null;
  projectPath?: string;
  /** 右面板宿主传入的像素宽；主区标签宿主缺省（面板铺满容器）。 */
  width?: number;
  active: boolean;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  onClose?: () => void;
}

/** 会话绑定的内嵌浏览器面板：会话态、命令动作与展示组件的组装壳。 */
export function BrowserPanel({
  sessionId,
  projectPath,
  width,
  active,
  expanded = false,
  onToggleExpanded,
  onClose,
}: BrowserPanelProps) {
  const containerRef = useRef<HTMLElement>(null);
  const session = useBrowserPanelSession(sessionId, active, containerRef);
  const commands = useBrowserPanelCommands({ sessionId, projectPath, session });

  const { status, logs, error, canvasRef } = session;
  const { busy, stopping } = commands;

  const state = status?.state ?? "closed";
  const connected = state !== "closed" && state !== "page_closed";
  const pageClosed = state === "page_closed";
  const stateLabel = stopping ? "正在停止" : (BROWSER_STATE_LABELS[state] ?? state);
  const statusText = sessionId
    ? status?.message
      ? `${stateLabel} · ${status.message}`
      : stateLabel
    : "未选择会话";
  const canOpenCurrentUrl = Boolean(status?.url && status.url !== "about:blank");

  return (
    <aside
      ref={containerRef}
      aria-label="内置浏览器"
      className="flex h-full w-full min-h-0 flex-col overflow-hidden bg-background"
      style={width != null ? { width } : undefined}
    >
      <BrowserPanelHeader
        statusText={statusText}
        connected={connected}
        busy={busy}
        stopping={stopping}
        hasSession={Boolean(sessionId)}
        canOpenCurrentUrl={canOpenCurrentUrl}
        onGoBack={() => void commands.goBack()}
        onStart={() => void commands.startBrowser()}
        onStop={() => void commands.stopBrowser()}
        onImportProfile={() => void commands.importChromeProfile()}
        onOpenExternal={() => void commands.openCurrentUrl()}
        expanded={expanded}
        onToggleExpanded={onToggleExpanded}
        onClose={onClose}
      />
      <BrowserAddressBar
        url={status?.url ?? ""}
        connected={connected}
        busy={busy || stopping}
        hasSession={Boolean(sessionId)}
        onReload={() => void commands.reloadPage()}
        onNavigate={(url) => void commands.navigateTo(url)}
      />
      <BrowserStage
        canvasRef={canvasRef}
        busy={busy || stopping}
        hasSession={Boolean(sessionId)}
        connected={connected}
        pageClosed={pageClosed}
        onCanvasClick={(event) => void commands.handleCanvasClick(event)}
        onStart={() => void commands.startBrowser()}
      />
      <BrowserLogPane error={error} logs={logs} />
    </aside>
  );
}
