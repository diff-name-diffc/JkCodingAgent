export function shortenPath(p: string) {
  return p.replace(/^\/Users\/[^/]+/, "~");
}

export function load<T>(key: string, fallback: T): T {
  try {
    const r = localStorage.getItem(key);
    return r ? JSON.parse(r) : fallback;
  } catch {
    return fallback;
  }
}
export function save<T>(key: string, val: T) {
  // 隐私模式/配额满时 localStorage 会抛错：偏好写入失败不应中断交互。
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (error) {
    console.warn("写入 localStorage 失败:", key, error);
  }
}

/** 相对时间：1 分钟内「刚刚」，之后按 分钟/小时/天，超过 7 天显示 M/D。 */
export function formatRelativeTime(iso: string): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return "";
  const diff = Date.now() - time;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  const d = new Date(time);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function getGitStatusLabel(status: string): string {
  switch (status) {
    case "A":
      return "A";
    case "D":
      return "D";
    case "M":
      return "M";
    case "R":
      return "R";
    case "?":
      return "U";
    case "U":
      return "!";
    default:
      return status;
  }
}

// ── Git 文件路径工具 ──────────────────────────────────────────────────────────

/** 取路径最后一段（POSIX 与 Windows 分隔符都识别；无分隔符时返回原文）。 */
export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function fileDir(path: string): string {
  const parts = path.split("/");
  return parts.length > 1 ? parts.slice(0, -1).join("/") : "";
}
