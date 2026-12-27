export function blobToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = typeof reader.result === "string" && reader.result.split(",")[1];
      if (data) resolve(data);
      else reject(new Error(`无法读取文件内容：${file instanceof File ? file.name : "画板截图"}`));
    };
    reader.onerror = () =>
      reject(
        reader.error ?? new Error(`文件读取失败：${file instanceof File ? file.name : "画板截图"}`),
      );
    reader.onabort = () =>
      reject(new Error(`文件读取中止：${file instanceof File ? file.name : "画板截图"}`));
    reader.readAsDataURL(file);
  });
}
