import { useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  KeyRound,
  Maximize2,
  Minimize2,
  Power,
  RefreshCw,
  Square,
  X,
} from "lucide-react";
import { isImeComposing } from "../../lib/keyboard-bindings";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";

interface BrowserPanelHeaderProps {
  url: string;
  statusText: string;
  connected: boolean;
  busy: boolean;
  stopping: boolean;
  hasSession: boolean;
  canOpenCurrentUrl: boolean;
  onGoBack: () => void;
  onReload: () => void;
  onNavigate: (url: string) => void;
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
  type,
  children,
}: {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  pressed?: boolean;
  type?: "button" | "submit";
  children: ReactNode;
}) {
  return (
    <Button
      type={type}
      variant="ghost"
      size="icon-sm"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      className="aria-pressed:bg-primary-soft aria-pressed:text-link"
    >
      {children}
    </Button>
  );
}

export function BrowserPanelHeader({
  url,
  statusText,
  connected,
  busy,
  stopping,
  hasSession,
  canOpenCurrentUrl,
  onGoBack,
  onReload,
  onNavigate,
  onStart,
  onStop,
  onImportProfile,
  onOpenExternal,
  expanded = false,
  onToggleExpanded,
  onClose,
}: BrowserPanelHeaderProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const display = url === "about:blank" ? "" : url;
  const destination = (draft ?? display).trim();
  const manualControlDisabled = !hasSession || busy || stopping;

  return (
    <form
      className="@container flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border-subtle bg-sidebar backdrop-blur-glass px-2.5 py-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!destination || manualControlDisabled) return;
        onNavigate(destination);
        setDraft(null);
      }}
    >
      <div className="flex shrink-0 items-center gap-0.5">
        <HeaderIconButton
          label="返回上一页"
          onClick={onGoBack}
          disabled={manualControlDisabled || !connected}
        >
          <ArrowLeft aria-hidden="true" />
        </HeaderIconButton>
        <HeaderIconButton
          label="刷新页面"
          onClick={() => {
            setDraft(null);
            onReload();
          }}
          disabled={manualControlDisabled || !connected}
        >
          <RefreshCw aria-hidden="true" />
        </HeaderIconButton>
      </div>

      <div className="flex min-w-0 grow basis-44 items-center gap-1">
        <Input
          aria-label="浏览器地址"
          placeholder="输入网址"
          inputMode="url"
          value={draft ?? display}
          disabled={manualControlDisabled}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (isImeComposing(event)) return;
            if (event.key === "Escape") {
              event.preventDefault();
              setDraft(null);
            }
          }}
          className="h-control-md min-w-0 flex-1 font-mono text-xs"
          spellCheck={false}
          autoComplete="off"
        />
        <HeaderIconButton
          type="submit"
          label="打开该地址"
          disabled={manualControlDisabled || !destination}
        >
          <ArrowRight aria-hidden="true" />
        </HeaderIconButton>
      </div>

      <div className="ms-auto flex max-w-full flex-wrap items-center gap-1">
        <Badge
          variant={connected ? "success" : "neutral"}
          className="max-w-44 truncate font-normal"
          title={statusText}
        >
          <span className="truncate">{statusText}</span>
        </Badge>
        <div className="flex items-center gap-0.5">
          <HeaderIconButton label="启动浏览器" onClick={onStart} disabled={manualControlDisabled}>
            <Power aria-hidden="true" />
          </HeaderIconButton>
          <HeaderIconButton
            label="关闭浏览器"
            onClick={onStop}
            disabled={!hasSession || busy || stopping}
          >
            <Square aria-hidden="true" />
          </HeaderIconButton>
          <HeaderIconButton
            label="导入 Chrome 登录态"
            onClick={onImportProfile}
            disabled={manualControlDisabled}
          >
            <KeyRound aria-hidden="true" />
          </HeaderIconButton>
          <HeaderIconButton
            label="外部浏览器打开"
            onClick={onOpenExternal}
            disabled={!canOpenCurrentUrl}
          >
            <ExternalLink aria-hidden="true" />
          </HeaderIconButton>
          {onToggleExpanded && (
            <HeaderIconButton
              label={expanded ? "还原宽度" : "展开面板"}
              onClick={onToggleExpanded}
              pressed={expanded}
            >
              {expanded ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
            </HeaderIconButton>
          )}
          {onClose && (
            <HeaderIconButton label="关闭面板" onClick={onClose}>
              <X aria-hidden="true" />
            </HeaderIconButton>
          )}
        </div>
      </div>
    </form>
  );
}
