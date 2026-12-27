import { invoke } from "@tauri-apps/api/core";
import { uploadToDraft } from "../../stores/composer-store";
import { blobToBase64 } from "../../utils/blob";
import { toast } from "../Toast";
import { isImageFile } from "./file-attachments";
import {
  appendUploadedFileReferences,
  formatUploadSizeLimit,
  MAX_UPLOAD_FILE_BYTES,
} from "./upload-files";

export async function saveChatImage(workspaceId: string, image: Blob) {
  return invoke<string>("save_chat_image", {
    workspaceId,
    imageDataBase64: await blobToBase64(image),
  });
}

export function attachFiles(workspaceId: string, files: File[], imagesOnly: boolean) {
  return uploadToDraft(workspaceId, files, async (file) => {
    const image = isImageFile(file);
    if (!image && imagesOnly) {
      toast.warning("项目会话仅支持添加图片，已跳过 " + file.name);
      return null;
    }
    if (!image && file.size > MAX_UPLOAD_FILE_BYTES) {
      toast.error(`${file.name} 超过 ${formatUploadSizeLimit()}，未上传。`);
      return null;
    }
    try {
      if (image) {
        const imageId = await saveChatImage(workspaceId, file);
        return (draft) => ({ ...draft, images: [...draft.images, imageId] });
      }
      const { path } = await invoke<{ path: string }>("chat_upload_file", {
        workspaceId,
        fileName: file.name,
        dataBase64: await blobToBase64(file),
      });
      return (draft) => ({ ...draft, text: appendUploadedFileReferences(draft.text, [path]) });
    } catch (error) {
      toast.error(`添加 ${file.name} 失败：${String(error)}`);
      return null;
    }
  });
}
