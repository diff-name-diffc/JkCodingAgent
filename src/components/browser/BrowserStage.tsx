import type { MouseEvent, RefObject } from "react";
import { MonitorDot, Power } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";

export interface BrowserStageProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  busy: boolean;
  readOnly: boolean;
  hasSession: boolean;
  connected: boolean;
  pageClosed: boolean;
  onCanvasClick: (event: MouseEvent<HTMLCanvasElement>) => void;
  onStart?: () => void;
}

export function BrowserStage({
  canvasRef,
  busy,
  readOnly,
  hasSession,
  connected,
  pageClosed,
  onCanvasClick,
  onStart,
}: BrowserStageProps) {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden bg-background">
      {hasSession && connected ? (
        <canvas
          ref={canvasRef}
          onClick={busy || readOnly ? undefined : onCanvasClick}
          aria-label={readOnly ? "浏览器实时画面，自动化运行期间仅可观察" : "浏览器实时画面"}
          className={cn(
            "block h-full w-full bg-sidebar object-contain",
            busy ? "cursor-progress" : readOnly ? "cursor-default" : "cursor-pointer",
          )}
        />
      ) : (
        <div className="flex max-w-xs flex-col items-center gap-3 px-6 text-center">
          <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <MonitorDot className="size-5" strokeWidth={1.7} aria-hidden="true" />
          </span>
          <h2 className="m-0 text-xs font-semibold text-foreground">
            {!hasSession ? "未选择会话" : pageClosed ? "浏览器页面已关闭" : "浏览器未连接"}
          </h2>
          <p className="text-xs leading-5 text-muted-foreground">
            {hasSession
              ? pageClosed
                ? "页面标签已被关闭，可重新启动浏览器继续操作。"
                : "启动内嵌浏览器后，这里会显示实时画面并支持点击交互。"
              : "先选择一个会话，再启动与它绑定的内嵌浏览器。"}
          </p>
          {hasSession && onStart && (
            <Button type="button" size="sm" onClick={onStart} disabled={busy}>
              <Power aria-hidden="true" />
              {pageClosed ? "重新启动浏览器" : "启动浏览器"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
