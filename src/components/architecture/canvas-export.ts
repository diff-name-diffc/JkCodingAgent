import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

/** 区域截图导出选项（全画布感知截图与执行报告区域截图共用口径）。 */
export function canvasExportOptions(
  elements: ExcalidrawElement[],
  files: ReturnType<ExcalidrawImperativeAPI["getFiles"]>,
) {
  return {
    elements,
    files,
    mimeType: "image/jpeg",
    quality: 0.8,
    maxWidthOrHeight: 1600,
    exportPadding: 24,
    appState: {
      exportBackground: true,
      viewBackgroundColor: "#ffffff",
    },
  };
}
