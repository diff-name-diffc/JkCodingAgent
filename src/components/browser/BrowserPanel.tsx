import { useRef } from "react";
import { BrowserAddressBar } from "./BrowserAddressBar";
import { BrowserLogPane } from "./BrowserLogPane";
import { BrowserPanelHeader } from "./BrowserPanelHeader";
import { BrowserStage } from "./BrowserStage";
import { useBrowserPanel } from "./use-browser-panel";

const BROWSER_STATE_LABELS: Record<string, string> = {
  closed: "未启动",
  page_closed: "页面已关闭",
  starting: "启动中",
  ready: "就绪",
  stopping: "正在停止",
};

interface BrowserPanelProps {
  sessionId: string | null;
  active: boolean;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  onClose?: () => void;
}

/** 会话绑定的内嵌浏览器面板：会话态、命令动作与展示组件的组装壳。 */
export function BrowserPanel({
  sessionId,
  active,
  expanded = false,
  onToggleExpanded,
  onClose,
}: BrowserPanelProps) {
  const containerRef = useRef<HTMLElement>(null);
  const commands = useBrowserPanel(sessionId, active, containerRef);
  const { status, logs, error, canvasRef, busy, stopping } = commands;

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
    >
      <BrowserPanelHeader
        statusText={statusText}
        connected={connected}
        busy={busy}
        stopping={stopping}
        hasSession={Boolean(sessionId)}
        canOpenCurrentUrl={canOpenCurrentUrl}
        onGoBack={commands.goBack}
        onStart={commands.startBrowser}
        onStop={commands.stopBrowser}
        onImportProfile={commands.importChromeProfile}
        onOpenExternal={commands.openCurrentUrl}
        expanded={expanded}
        onToggleExpanded={onToggleExpanded}
        onClose={onClose}
      />
      <BrowserAddressBar
        url={status?.url ?? ""}
        connected={connected}
        busy={busy || stopping}
        hasSession={Boolean(sessionId)}
        onReload={commands.reloadPage}
        onNavigate={commands.navigateTo}
      />
      <BrowserStage
        canvasRef={canvasRef}
        busy={busy || stopping}
        hasSession={Boolean(sessionId)}
        connected={connected}
        pageClosed={pageClosed}
        onCanvasClick={commands.handleCanvasClick}
        onStart={commands.startBrowser}
      />
      <BrowserLogPane error={error} logs={logs} />
    </aside>
  );
}
