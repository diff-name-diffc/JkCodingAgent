import type { MouseEvent, RefObject } from "react";
import { MonitorDot, Power } from "lucide-react";
import { cn } from "../../lib/cn";
import { EmptyState } from "../ui/empty-state";
import { Button } from "../ui/button";

interface BrowserStageProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  busy: boolean;
  hasSession: boolean;
  connected: boolean;
  pageClosed: boolean;
  onCanvasClick: (event: MouseEvent<HTMLCanvasElement>) => void;
  onStart?: () => void;
}

export function BrowserStage({
  canvasRef,
  busy,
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
          onClick={busy ? undefined : onCanvasClick}
          aria-label="浏览器实时画面"
          className={cn(
            "block h-full w-full bg-sidebar object-contain",
            busy ? "cursor-progress" : "cursor-pointer",
          )}
        />
      ) : (
        <div className="chat-scroll max-h-full w-full overflow-auto">
          <EmptyState
            icon={<MonitorDot />}
            className="mx-auto max-w-xs py-4"
            title={!hasSession ? "未选择会话" : pageClosed ? "浏览器页面已关闭" : "浏览器未连接"}
            description={
              hasSession
                ? "输入网址或启动浏览器，即可在这里查看和操作页面。"
                : "选择会话后即可打开内置浏览器。"
            }
            action={
              hasSession &&
              onStart && (
                <Button size="sm" onClick={onStart} disabled={busy}>
                  <Power aria-hidden />
                  {pageClosed ? "重新启动浏览器" : "启动浏览器"}
                </Button>
              )
            }
          />
        </div>
      )}
    </div>
  );
}
