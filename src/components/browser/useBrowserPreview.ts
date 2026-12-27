import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { BrowserFrameEvent } from "../../types";
import { getBrowserPreviewFrame, observeBrowserPreview } from "./browser-preview-channel";
import { PreviewCanvas } from "./preview-canvas";
import { usePreviewVisibility } from "./usePreviewVisibility";

interface BrowserPreviewOptions {
  sessionId: string | null;
  enabled: boolean;
  containerRef: RefObject<HTMLElement | null>;
}

export function useBrowserPreview({ sessionId, enabled, containerRef }: BrowserPreviewOptions) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef<BrowserFrameEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const painter = useRef<PreviewCanvas | null>(null);
  const visible = usePreviewVisibility(containerRef);
  const state = useRef({ enabled, visible });
  state.current = { enabled, visible };

  useLayoutEffect(() => {
    const surface = new PreviewCanvas(setError);
    painter.current = surface;
    const cached = sessionId ? getBrowserPreviewFrame(sessionId) : null;
    latest.current = cached;
    if (cached && canvasRef.current) surface.present(canvasRef.current, cached);
    else surface.clear(canvasRef.current);
    setError(null);
    return () => {
      surface.clear();
      painter.current = null;
    };
  }, [sessionId]);

  useLayoutEffect(() => {
    if (!visible) {
      painter.current?.pause();
      return;
    }
    const canvas = canvasRef.current;
    if (canvas && latest.current) painter.current?.present(canvas, latest.current);
  });

  useEffect(() => {
    if (!sessionId || !visible || !enabled) return;
    const unsubscribe = observeBrowserPreview({
      sessionId,
      onFrame: (next) => {
        if (
          !state.current.enabled ||
          !state.current.visible ||
          document.visibilityState !== "visible"
        )
          return;
        latest.current = next;
        if (canvasRef.current) painter.current?.present(canvasRef.current, next);
        setError(null);
      },
      onError: (message) => setError(message),
    });
    return unsubscribe;
  }, [enabled, sessionId, visible]);

  return { canvasRef, error };
}
