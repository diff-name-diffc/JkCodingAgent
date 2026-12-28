import { MessageSquare, MonitorDot, PanelRight, Terminal } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";

export function StatusDockBar({
  chat,
  editor,
  terminal,
  browser,
  hasEditor,
  onChat,
  onEditor,
  onTerminal,
  onBrowser,
}: {
  chat: boolean;
  editor: boolean;
  terminal: boolean;
  browser: boolean;
  hasEditor: boolean;
  onChat: () => void;
  onEditor: () => void;
  onTerminal: () => void;
  onBrowser: () => void;
}) {
  const items = [
    { label: "会话", icon: MessageSquare, pressed: chat, action: onChat },
    ...(hasEditor
      ? [{ label: "编辑区", icon: PanelRight, pressed: editor, action: onEditor }]
      : []),
    { label: "终端", icon: Terminal, pressed: terminal, action: onTerminal },
    { label: "浏览器", icon: MonitorDot, pressed: browser, action: onBrowser },
  ];
  return (
    <footer
      aria-label="工作区面板"
      className="@container flex shrink-0 items-center gap-1 border-t border-border-subtle bg-sidebar backdrop-blur-glass px-2 py-1"
    >
      {items.map(({ label, icon: Icon, pressed, action }) => (
        <Button
          key={label}
          aria-label={label}
          title={label}
          variant="ghost"
          size="sm"
          aria-pressed={pressed}
          onClick={action}
          className={cn(
            "gap-1.5 px-2 aria-pressed:bg-primary-soft aria-pressed:text-link",
            label === "终端" && "ms-auto",
          )}
        >
          <Icon aria-hidden />
          <span className="hidden @sm:inline">{label}</span>
        </Button>
      ))}
    </footer>
  );
}
