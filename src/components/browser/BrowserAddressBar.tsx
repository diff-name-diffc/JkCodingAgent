import { useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { isImeComposing } from "../../lib/keyboard-bindings";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

interface Props {
  url: string;
  connected: boolean;
  busy: boolean;
  hasSession: boolean;
  onReload: () => void;
  onNavigate: (url: string) => void;
}

export function BrowserAddressBar({
  url,
  connected,
  busy,
  hasSession,
  onReload,
  onNavigate,
}: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const display = url === "about:blank" ? "" : url;
  const destination = (draft ?? display).trim();
  const disabled = !hasSession || busy;
  return (
    <form
      className="flex shrink-0 items-center gap-1 border-b border-border-subtle bg-sidebar px-2 py-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!destination || disabled) return;
        onNavigate(destination);
        setDraft(null);
      }}
    >
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="刷新页面"
        title="刷新页面"
        disabled={disabled || !connected}
        onClick={() => {
          setDraft(null);
          onReload();
        }}
      >
        <RefreshCw aria-hidden />
      </Button>
      <Input
        aria-label="浏览器地址"
        placeholder="输入网址"
        inputMode="url"
        value={draft ?? display}
        disabled={disabled}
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
      <Button
        variant="ghost"
        size="icon-sm"
        type="submit"
        aria-label="打开该地址"
        title="打开该地址"
        disabled={disabled || !destination}
      >
        <ArrowRight aria-hidden />
      </Button>
    </form>
  );
}
