import { useRef, useState, type PointerEvent } from "react";
import { useSplitterKeyboard, type SplitterKeyboardConfig } from "./use-splitter-keyboard";

/** 拖动时只更新本地尺寸。捕获指针，松开时才提交偏好，取消或卸载无需全局监听器。 */
export function useSplitter(config: SplitterKeyboardConfig) {
  const [drag, setDrag] = useState<number | null>(null);
  const anchor = useRef({ start: 0, value: 0, scale: 1 });
  const value = drag ?? config.getValue();
  const keyboard = useSplitterKeyboard({ ...config, getValue: () => value });
  const vertical = config.orientation === "vertical";
  const position = (event: PointerEvent<HTMLElement>) => (vertical ? event.clientX : event.clientY);
  return {
    value,
    dragging: drag !== null,
    separator: {
      ...keyboard,
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (event.button !== 0 || !event.isPrimary) return;
        const element = event.currentTarget;
        const parent = element.parentElement;
        if (!parent) return;
        const scale =
          config.mode === "ratio"
            ? Math.max(1, vertical ? parent.clientWidth : parent.clientHeight)
            : 1;
        anchor.current = { start: position(event), value, scale };
        element.setPointerCapture(event.pointerId);
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const { start, value, scale } = anchor.current;
        const next = value + ((position(event) - start) * (config.invert ? -1 : 1)) / scale;
        const { min, max } = config.getBounds();
        setDrag(Math.max(min, Math.min(max, next)));
      },
      onPointerUp(event: PointerEvent<HTMLElement>) {
        if (event.currentTarget.hasPointerCapture(event.pointerId) && drag !== null)
          config.onCommit(drag);
        setDrag(null);
      },
      onLostPointerCapture() {
        setDrag(null);
      },
    },
  };
}
