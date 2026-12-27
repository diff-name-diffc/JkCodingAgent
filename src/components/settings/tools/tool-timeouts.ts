import type { AgentToolInfo, AhaSettingsV2, ToolTimeoutSettings } from "../../../types";

const FIELDS = [
  { name: "generate_image", key: "generateImageSecs", label: "图片生成" },
  { name: "edit_image", key: "editImageSecs", label: "图片编辑" },
  { name: "fetch_image", key: "fetchImageSecs", label: "图片下载" },
] as const satisfies { name: string; key: keyof ToolTimeoutSettings; label: string }[];

export function timeoutFields(catalog: AgentToolInfo[]) {
  return FIELDS.map((field) => {
    const timeout = catalog.find((tool) => tool.name === field.name)?.timeout;
    if (
      !timeout ||
      ![timeout.min, timeout.max, timeout.defaultSecs].every(Number.isSafeInteger) ||
      timeout.min < 1 ||
      timeout.min > timeout.defaultSecs ||
      timeout.defaultSecs > timeout.max
    ) {
      throw new Error(field.name + " 的超时策略缺失或无效");
    }
    return { ...field, ...timeout };
  });
}

export function patchToolTimeouts(
  settings: AhaSettingsV2,
  key: keyof ToolTimeoutSettings,
  value: number | undefined,
) {
  const next = { ...settings.toolTimeouts };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return { ...settings, toolTimeouts: next };
}
