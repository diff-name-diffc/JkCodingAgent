/**
 * 解析带边界的数字输入（设置页数字框共用）：空白或越界返回 null，
 * 由调用方决定回退默认值还是保持空态。
 */
export function parseBoundedNumberInput(
  raw: string,
  min: number,
  max = Number.POSITIVE_INFINITY,
): number | null {
  if (!raw.trim()) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}
