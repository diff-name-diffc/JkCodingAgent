import { invoke } from "@tauri-apps/api/core";
import type { BrowserStatus } from "../../types";

export type BrowserAction =
  | { kind: "navigate"; url: string }
  | { kind: "back" | "reload" }
  | { kind: "click"; x: number; y: number };

export function performBrowserAction(sessionId: string, action: BrowserAction) {
  return invoke<BrowserStatus>("browser_action", { sessionId, action });
}

/** 预览画面使用 object-contain 居中。黑边或留白中的点击不转发给网页。 */
export function previewPoint(
  frame: { width: number; height: number },
  box: { width: number; height: number; left: number; top: number },
  clientX: number,
  clientY: number,
) {
  if (frame.width <= 0 || frame.height <= 0 || box.width <= 0 || box.height <= 0) return null;
  const scale = Math.min(box.width / frame.width, box.height / frame.height);
  const x = (clientX - box.left - (box.width - frame.width * scale) / 2) / scale;
  const y = (clientY - box.top - (box.height - frame.height * scale) / 2) / scale;
  return x >= 0 && y >= 0 && x < frame.width && y < frame.height ? { x, y } : null;
}
