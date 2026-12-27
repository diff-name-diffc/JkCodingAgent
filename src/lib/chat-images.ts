// 宿主将图片作为路径交给内核。展示时只提取登记 ID，读取和归属校验由宿主负责。
const managedPath =
  /^(?:[A-Za-z]:)?\/(?:[^/\r\n]+\/)*\.jkcodingagent\/chat-images\/([\w-]{1,64})\/([a-zA-Z0-9-]{8,64})\.(?:png|jpe?g|gif|webp)$/;
const attachmentHeader = "\n\n[附加图片路径]\n";
const filePrefix = "- 附图文件：";

export function chatImageId(path: string, threadId?: string) {
  const match = managedPath.exec(path.replace(/\\/g, "/"));
  return match && (threadId === undefined || match[1] === threadId) ? match[2] : undefined;
}

/** 历史和实时流共用。只折叠完整且属于当前会话的宿主尾注，其他输入原样显示。 */
export function userMessageContent(threadId: string, text: string, images: string[] = []) {
  const start = text.lastIndexOf(attachmentHeader);
  if (start < 0) return { text, images };
  const refs: string[] = [];
  for (const line of text.slice(start + attachmentHeader.length).split("\n")) {
    const id = line.startsWith(filePrefix) && chatImageId(line.slice(filePrefix.length), threadId);
    if (!id) return { text, images };
    refs.push(`chat-image://${id}`);
  }
  return { text: text.slice(0, start), images: images.length ? images : refs };
}
