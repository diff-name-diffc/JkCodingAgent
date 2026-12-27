import { defaultSchema } from "rehype-sanitize";

/**
 * Markdown 渲染共享的 rehype-sanitize schema（聊天气泡与懒加载文档预览共用）。
 * 放行 `chat-image://`、`data:image/` 与 Tauri `asset://`，避免默认 src 白名单剥掉图片。
 */
export const markdownSafeSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames || []), "video", "audio", "source", "details", "summary"],
  attributes: {
    ...defaultSchema.attributes,
    // 不放行任意元素的 style（防 background-image 等外链请求）；span/div 的 style
    // 供 rehypeRaw 保留的内联标记使用。KaTeX 样式不依赖业务内联样式白名单。
    "*": [...(defaultSchema.attributes?.["*"] || []), "className"],
    video: ["src", "controls", "width", "height", "muted", "autoplay", "loop"],
    audio: ["src", "controls"],
    source: ["src", "type"],
    details: ["open"],
    img: ["src", "alt", "width", "height", "loading", ...(defaultSchema.attributes?.img || [])],
    a: ["href", "target", "rel", ...(defaultSchema.attributes?.a || [])],
    code: ["className"],
    span: ["className", "style", ...(defaultSchema.attributes?.span || [])],
    div: ["className", "style"],
    td: ["align", "className"],
    th: ["align", "className"],
  },
  protocols: {
    ...(defaultSchema.protocols || {}),
    src: [
      ...((defaultSchema.protocols && defaultSchema.protocols.src) || ["http", "https"]),
      "chat-image",
      "data",
      "asset",
    ],
    href: [
      ...((defaultSchema.protocols && defaultSchema.protocols.href) || ["http", "https"]),
      "asset",
    ],
  },
};

const SAFE_PROTOCOL = /^(?:https?:|irc?:|ircs?:|mailto:|xmpp:)$/i;

/** URL 白名单：内部资源协议与相对/锚点地址放行，其余仅保留 SAFE_PROTOCOL。 */
export function markdownUrlTransform(url: string) {
  if (
    url.startsWith("data:image/") ||
    url.startsWith("asset://") ||
    url.startsWith("http://asset.localhost/") ||
    url.startsWith("chat-image://") ||
    url.startsWith("/")
  ) {
    return url;
  }
  const colon = url.indexOf(":");
  const questionMark = url.indexOf("?");
  const numberSign = url.indexOf("#");
  if (
    colon < 0 ||
    (questionMark > -1 && colon > questionMark) ||
    (numberSign > -1 && colon > numberSign) ||
    SAFE_PROTOCOL.test(url.slice(0, colon + 1))
  ) {
    return url;
  }
  return "";
}
