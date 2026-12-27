export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/");
}

/** 剪贴板里的文件项（粘贴截图 / 从访达复制的文件）；纯文本粘贴返回空。 */
export function clipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files: File[] = [];
  for (const item of Array.from(data.items)) {
    if (item.kind === "file") {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files;
}
