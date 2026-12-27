import { useLayoutEffect, useState, type RefObject } from "react";
import { loadJson, saveJson } from "../lib/local-storage";
import { useSplitter } from "./use-splitter";

const PANELS = {
  browser: { storage: "nezha.chat.browserPanelWidth", min: 420, main: 460, name: "浏览器" },
  assistant: {
    storage: "jkcodingagent.architecture.chat.width.v1",
    min: 320,
    main: 520,
    name: "架构助手",
  },
};
type Panel = keyof typeof PANELS;

/** 用实际剩余空间约束两栏，窗口缩小时保留上一次显式调整的宽度。 */
export function dockedLayout(panel: Panel, width: number, stored: number | null) {
  const { min, main } = PANELS[panel];
  const available = width - main;
  const max = Math.max(min, Math.min(available, Math.floor(width * 0.6)));
  const clamp = (size: number) => Math.max(min, Math.min(max, size));
  const initial = clamp(panel === "assistant" ? 360 : Math.round(width * 0.4));
  return { min, max, initial, value: clamp(stored ?? initial), compact: available < min };
}

export function useDockedPanel(panel: Panel, host: RefObject<HTMLElement | null>) {
  const { storage, name } = PANELS[panel];
  const [width, setWidth] = useState(0);
  const [stored, setStored] = useState(() => {
    const value = loadJson<unknown>(storage, null);
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  });
  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    // 后台工作区暂时不参与布局，保留最近的有效宽度和分栏状态。
    const measure = () => {
      if (node.clientWidth > 0) setWidth(node.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [host]);

  const layout = dockedLayout(panel, width, stored);
  const { value, separator } = useSplitter({
    orientation: "vertical",
    mode: "px",
    invert: true,
    ariaLabel: `方向键调整${name}宽度，双击恢复默认`,
    getValue: () => layout.value,
    getBounds: () => layout,
    getDefaultValue: () => layout.initial,
    onCommit(next) {
      setStored(next);
      saveJson(storage, next);
    },
  });
  return { width: value, separator, compact: layout.compact };
}
