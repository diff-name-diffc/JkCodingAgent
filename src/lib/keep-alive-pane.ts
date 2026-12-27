/**
 * 可保活面板的挂载/可见状态机：
 * - mounted：组件与内部实例（Excalidraw / xterm / PTY）保持存活；
 * - visible：面板在布局中显示（隐藏仅切换 CSS，不卸载组件）。
 *
 * 未挂载时 hide 不产生「隐藏但未挂载」之外的空转态；仅 terminate 卸载实例。
 */
export interface KeepAlivePaneState {
  mounted: boolean;
  visible: boolean;
}

export type KeepAlivePaneAction = "open" | "hide" | "toggle" | "terminate";

export const KEEP_ALIVE_PANE_CLOSED: KeepAlivePaneState = { mounted: false, visible: false };

export function nextKeepAlivePaneState(
  state: KeepAlivePaneState,
  action: KeepAlivePaneAction,
): KeepAlivePaneState {
  switch (action) {
    case "open":
      return state.mounted && state.visible ? state : { mounted: true, visible: true };
    case "hide":
      if (!state.mounted) return KEEP_ALIVE_PANE_CLOSED;
      return state.visible ? { mounted: true, visible: false } : state;
    case "terminate":
      return KEEP_ALIVE_PANE_CLOSED;
    case "toggle":
      if (!state.mounted) return { mounted: true, visible: true };
      return state.visible ? { mounted: true, visible: false } : { mounted: true, visible: true };
  }
}
