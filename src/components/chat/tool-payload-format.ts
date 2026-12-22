/**
 * 工具入参/出参的序列化与剪贴板截断（单一口径）。
 *
 * 展示（tool-call-data 的 ToolCallData）与「复制失败工具详情」报告共用，
 * 避免两处美化规则漂移：JSON 字符串美化重排、非 JSON 原文保留、对象直接
 * 序列化。本模块不依赖 React / shiki，node 环境可直接单测。
 */

/** 剪贴板单字段默认上限（字符）：防御超长工具产物撑爆剪贴板与下游编辑器。 */
export const DEFAULT_CLIPBOARD_FIELD_LIMIT = 20000;

/** 展示前序列化：JSON 字符串美化重排，非 JSON 原文保留，对象直接序列化。 */
export function serializeData(value: unknown): string {
  if (typeof value === "string") {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value, null, 2) ?? String(value);
}

/**
 * 超限截断并标注原文长度：截断标记本身必须可见，避免下游误把半截 JSON 当真。
 * limit <= 0 视为不截断（调用方显式关闭上限）。
 */
export function truncateForClipboard(text: string, limit = DEFAULT_CLIPBOARD_FIELD_LIMIT): string {
  if (limit <= 0 || text.length <= limit) return text;
  return `${text.slice(0, limit)}\n…（已截断，原文 ${text.length} 字符）`;
}
