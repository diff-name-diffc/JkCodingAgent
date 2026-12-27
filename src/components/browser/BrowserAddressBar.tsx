import { useEffect, useState } from "react";
import type { KeyboardEvent } from "react";
import { ArrowRight, Lock, RefreshCw } from "lucide-react";
import { isImeComposing } from "../../lib/keyboard-bindings";

export interface BrowserAddressBarProps {
  url: string;
  connected: boolean;
  busy: boolean;
  hasSession: boolean;
  onReload: () => void;
  onNavigate: (url: string) => void;
}

const BUTTON_CLASS =
  "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50";

export function BrowserAddressBar({
  url,
  connected,
  busy,
  hasSession,
  onReload,
  onNavigate,
}: BrowserAddressBarProps) {
  const displayUrl = url || "about:blank";
  const [urlInput, setUrlInput] = useState(displayUrl);
  const [isEditingUrl, setIsEditingUrl] = useState(false);

  useEffect(() => {
    if (!isEditingUrl) setUrlInput(displayUrl);
  }, [displayUrl, isEditingUrl]);

  const submit = () => {
    setIsEditingUrl(false);
    if (!hasSession || busy) return;
    const value = urlInput.trim();
    if (!value || value === "about:blank") return;
    onNavigate(value);
  };

  const handleBlur = () => {
    const value = urlInput.trim();
    if (value && value !== displayUrl) submit();
    else setIsEditingUrl(false);
  };

  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b border-border-subtle bg-sidebar px-2.5 py-1.5">
      <button
        type="button"
        title="刷新页面"
        aria-label="刷新页面"
        onClick={onReload}
        disabled={!hasSession || !connected || busy}
        className={BUTTON_CLASS}
      >
        <RefreshCw className="size-3.5" aria-hidden="true" />
      </button>

      <form
        className="flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-control-border bg-input px-2 transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {connected && url && url !== "about:blank" && url.startsWith("https://") && (
          <span className="flex shrink-0 items-center text-success" title="HTTPS 安全连接">
            <Lock className="size-3" aria-hidden="true" />
            <span className="sr-only">HTTPS 安全连接</span>
          </span>
        )}

        {isEditingUrl ? (
          <>
            <input
              type="text"
              aria-label="浏览器地址"
              disabled={!hasSession || busy}
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                if (e.key === "Escape" && !isImeComposing(e)) {
                  e.preventDefault();
                  setIsEditingUrl(false);
                  setUrlInput(displayUrl);
                }
              }}
              onBlur={handleBlur}
              onFocus={(event) => event.currentTarget.select()}
              autoFocus
              spellCheck={false}
              autoComplete="off"
              className="h-8 min-w-0 flex-1 bg-transparent px-1 font-mono text-xs text-foreground outline-none"
            />
            <button
              type="submit"
              aria-label="打开该地址"
              title="打开该地址"
              className="flex size-6 shrink-0 items-center justify-center rounded-xs text-primary transition-colors hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-ring"
            >
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={!hasSession || busy}
            onClick={() => {
              setIsEditingUrl(true);
              setUrlInput(url || "");
            }}
            title={url || "输入要打开的网址"}
            className="flex h-8 min-w-0 flex-1 items-center rounded-xs px-1 text-left font-mono text-xs text-foreground transition-colors hover:bg-muted/60 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span
              className={
                url && url !== "about:blank" ? "truncate" : "truncate text-muted-foreground"
              }
            >
              {displayUrl}
            </span>
          </button>
        )}
      </form>
    </div>
  );
}
