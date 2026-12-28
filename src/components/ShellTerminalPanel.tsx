import { useEffect, useRef, useState } from "react";
import { mountTerminal } from "./shell/terminal";
import { connectTerminal } from "./shell/terminal-connection";
import { useSplitter } from "../hooks/use-splitter";
import { terminalDragBounds } from "./project/workspace-budget";
import { readWorkspaceChrome } from "../lib/design-tokens";
import { DEFAULT_WORKSPACE_PREFS } from "./project/workspace-prefs";
import { ChevronDown, X } from "lucide-react";
import { Button } from "./ui/button";
import { cn } from "../lib/cn";
import "@xterm/xterm/css/xterm.css";

interface Props {
  projectId: string;
  /** 所在项目工作区可见（项目切换保活时为 false）。 */
  isActive: boolean;
  /** dock 显示：false = CSS 隐藏，组件保持挂载、PTY 保活。 */
  visible: boolean;
  /** 隐藏面板（保留会话）：只收起 dock，不卸载组件、不杀 shell。 */
  onHide: () => void;
  /** 结束会话：卸载组件并终止进程；再次打开是全新 shell。 */
  onTerminate: () => void;
  height: number;
  /** 键盘步进/双击复位的即时提交通道；拖拽结束 也走此通道提交。 */
  onResizeCommit: (height: number) => void;
}

export function ShellTerminalPanel({
  projectId,
  isActive,
  visible,
  onHide,
  onTerminate,
  height,
  onResizeCommit,
}: Props) {
  const [ended, setEnded] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { value: renderedHeight, separator } = useSplitter({
    invert: true,
    orientation: "horizontal",
    mode: "px",
    ariaLabel: "方向键调整终端高度，双击恢复默认",
    getValue: () => height,
    getBounds: () => terminalDragBounds(window.innerHeight, readWorkspaceChrome()),
    getDefaultValue: () => DEFAULT_WORKSPACE_PREFS.terminalHeight,
    onCommit: onResizeCommit,
  });
  const containerRef = useRef<HTMLDivElement>(null);
  const instance = useRef<ReturnType<typeof mountTerminal> | null>(null);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const panel = mountTerminal(container);
    instance.current = panel;
    // StrictMode 的探测挂载不会启动子进程。
    let disconnect: (() => void) | undefined;
    const start = requestAnimationFrame(() => {
      disconnect = connectTerminal(projectId, panel.term, (error) => {
        panel.term.options.disableStdin = true;
        setEnded(error ?? "进程已退出");
      });
    });
    return () => {
      cancelAnimationFrame(start);
      disconnect?.();
      panel.dispose();
      instance.current = null;
    };
  }, [projectId, attempt]);
  useEffect(() => {
    if (!isActive || !visible) return;
    const frame = requestAnimationFrame(() => instance.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [isActive, visible, attempt]);
  return (
    <div
      className={cn(
        "relative flex w-full shrink-0 flex-col overflow-hidden border-t border-border-subtle bg-background",
        !visible && "hidden",
      )}
      style={{ height: renderedHeight }}
    >
      <div
        {...separator}
        className="group relative h-2 w-full shrink-0 cursor-row-resize touch-none bg-background focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border-subtle motion-safe:transition-colors group-hover:bg-primary group-focus-visible:bg-primary"
        />
      </div>
      <div className="flex min-h-control-md shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-sidebar backdrop-blur-glass px-3">
        <span className="text-xs font-medium text-foreground">终端</span>
        {ended && (
          <>
            <span
              role="status"
              title={ended}
              className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            >
              {ended}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setEnded(null);
                setAttempt((v) => v + 1);
              }}
            >
              重新启动
            </Button>
          </>
        )}
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onHide}
            title="隐藏终端面板（保留会话，可从底部状态栏恢复）"
            aria-label="隐藏终端面板（保留会话）"
          >
            <ChevronDown aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="hover:bg-destructive/10 hover:text-destructive"
            onClick={onTerminate}
            title="结束终端会话（终止 shell 进程）"
            aria-label="结束终端会话（终止 shell 进程）"
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div
        ref={containerRef}
        className="min-h-0 w-full flex-1 cursor-text overflow-hidden px-1.5 py-1"
      />
    </div>
  );
}
