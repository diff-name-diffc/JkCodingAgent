import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertCircle, Loader2 } from "lucide-react";
import { Button } from "../ui/button";
import { ImagePreviewPane } from "./ImagePreviewPane";
import { FilePaneHeader } from "./FilePaneHeader";

type ImagePreviewData = {
  dataUrl: string;
  mimeType: string;
  byteLength: number;
};

/** 图片文件 pane：统一路径工具行 + 棋盘格预览（使用共享头部）。 */
export function ImageFilePane({
  filePath,
  fileName,
  projectPath,
}: {
  filePath: string;
  fileName: string;
  projectPath: string;
}) {
  const [imagePreview, setImagePreview] = useState<ImagePreviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setImagePreview(null);
    setError(null);

    invoke<ImagePreviewData>("read_image_preview", { path: filePath, projectPath })
      .then((preview) => {
        if (!cancelled) {
          setImagePreview(preview);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(String(err));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [filePath, projectPath, reloadNonce]);

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-background">
      <FilePaneHeader
        projectPath={projectPath}
        filePath={filePath}
        meta={
          imagePreview
            ? `${imagePreview.mimeType} · ${(imagePreview.byteLength / 1024).toFixed(1)} KB`
            : null
        }
      />

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {loading && (
          <div
            className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground"
            role="status"
          >
            <Loader2 className="size-4 motion-safe:animate-spin text-primary" aria-hidden="true" />
            正在读取图片…
          </div>
        )}
        {error && !loading && (
          <div
            className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
            role="alert"
          >
            <AlertCircle className="size-6 text-destructive" strokeWidth={1.7} aria-hidden="true" />
            <p className="max-w-md break-words text-xs leading-5 text-foreground">{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              重试加载
            </Button>
          </div>
        )}
        {!loading && !error && imagePreview && (
          <ImagePreviewPane
            src={imagePreview.dataUrl}
            fileName={fileName}
            mimeType={imagePreview.mimeType}
            byteLength={imagePreview.byteLength}
          />
        )}
      </div>
    </div>
  );
}
