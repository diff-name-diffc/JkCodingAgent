export interface BrowserLogPaneProps {
  error: string | null;
  logs: string[];
}

export function BrowserLogPane({ error, logs }: BrowserLogPaneProps) {
  if (!error && logs.length === 0) return null;
  return (
    <div
      className="chat-scroll max-h-28 shrink-0 overflow-y-auto border-t border-border-subtle bg-muted/35 px-3 py-2 font-mono text-[11px] leading-4 text-muted-foreground"
      role="log"
      aria-label="浏览器运行日志"
    >
      {error && (
        <p className="whitespace-pre-wrap break-all text-destructive" role="alert">
          错误：{error}
        </p>
      )}
      {logs.map((item, index) => (
        <div key={`${index}-${item}`} className="whitespace-pre-wrap break-all">
          {item}
        </div>
      ))}
    </div>
  );
}
