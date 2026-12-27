/**
 * 非加密 FNV-1a 内容哈希，用于 Python 代码块内容指纹以匹配运行记录。
 * 算法保持稳定（改动会导致存量代码块的运行记录匹配失效）。
 */
export function stableHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h.toString(36);
}
