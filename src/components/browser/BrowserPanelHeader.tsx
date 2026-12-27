import type { ReactNode } from "react";
import {
  ArrowLeft,
  ExternalLink,
  KeyRound,
  Maximize2,
  Minimize2,
  Power,
  Square,
  X,
} from "lucide-react";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";

interface BrowserPanelHeaderProps {
  statusText: string;
  connected: boolean;
  busy: boolean;
  stopping: boolean;
  hasSession: boolean;
  canOpenCurrentUrl: boolean;
  onGoBack: () => void;
  onStart: () => void;
  onStop: () => void;
  onImportProfile: () => void;
  onOpenExternal: () => void;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  onClose?: () => void;
}

function HeaderIconButton({
  label,
  onClick,
  disabled = false,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      className="aria-pressed:bg-primary-soft aria-pressed:text-primary"
    >
      {children}
    </Button>
  );
}

export function BrowserPanelHeader({
  statusText,
  connected,
  busy,
  stopping,
  hasSession,
  canOpenCurrentUrl,
  onGoBack,
  onStart,
  onStop,
  onImportProfile,
  onOpenExternal,
  expanded = false,
  onToggleExpanded,
  onClose,
}: BrowserPanelHeaderProps) {
  const manualControlDisabled = !hasSession || busy || stopping;
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-sidebar px-3 py-2">
      <div className="flex min-w-0 grow basis-32 items-center gap-2">
        <span className="shrink-0 text-xs font-semibold text-foreground">浏览器</span>
        <Badge
          variant={connected ? "success" : "neutral"}
          className="max-w-56 truncate font-normal"
          title={statusText}
        >
          <span className="truncate">{statusText}</span>
        </Badge>
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-0.5">
        <HeaderIconButton
          label="返回上一页"
          onClick={onGoBack}
          disabled={!hasSession || !connected || busy || stopping}
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
        </HeaderIconButton>
        <HeaderIconButton label="启动浏览器" onClick={onStart} disabled={manualControlDisabled}>
          <Power className="size-3.5" aria-hidden="true" />
        </HeaderIconButton>
        <HeaderIconButton
          label="关闭浏览器"
          onClick={onStop}
          disabled={!hasSession || busy || stopping}
        >
          <Square className="size-3.5" aria-hidden="true" />
        </HeaderIconButton>
        <HeaderIconButton
          label="导入 Chrome 登录态"
          onClick={onImportProfile}
          disabled={manualControlDisabled}
        >
          <KeyRound className="size-3.5" aria-hidden="true" />
        </HeaderIconButton>
        <HeaderIconButton
          label="外部浏览器打开"
          onClick={onOpenExternal}
          disabled={!canOpenCurrentUrl}
        >
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </HeaderIconButton>
        {onToggleExpanded && (
          <HeaderIconButton
            label={expanded ? "还原宽度" : "展开面板"}
            onClick={onToggleExpanded}
            pressed={expanded}
          >
            {expanded ? (
              <Minimize2 className="size-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="size-3.5" aria-hidden="true" />
            )}
          </HeaderIconButton>
        )}
        {onClose && (
          <HeaderIconButton label="关闭面板" onClick={onClose}>
            <X className="size-3.5" aria-hidden="true" />
          </HeaderIconButton>
        )}
      </div>
    </div>
  );
}
