import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { isDarkActive } from "../../lib/theme";

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("read blob failed"));
    reader.readAsDataURL(blob);
  });
}

/** 区域截图导出选项（全画布感知截图与执行报告区域截图共用口径）。 */
export function canvasExportOptions(
  elements: ExcalidrawElement[],
  files: ReturnType<ExcalidrawImperativeAPI["getFiles"]>,
) {
  const dark = isDarkActive();
  return {
    elements,
    files,
    mimeType: "image/jpeg",
    quality: 0.8,
    maxWidthOrHeight: 1600,
    exportPadding: 24,
    appState: {
      exportWithDarkMode: dark,
      exportBackground: true,
      viewBackgroundColor: dark ? "#121212" : "#ffffff",
    },
  };
}
