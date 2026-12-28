import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { AlertCircle, Loader2 } from "lucide-react";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/empty-state";
import { FilePaneHeader } from "./FilePaneHeader";

interface ImagePreviewData {
  dataUrl: string;
  mimeType: string;
  byteLength: number;
}

const CHECKERBOARD_STYLE = {
  backgroundImage:
    "linear-gradient(45deg, rgb(255 255 255 / 0.04) 25%, transparent 25%, transparent 75%, rgb(255 255 255 / 0.04) 75%), linear-gradient(45deg, rgb(255 255 255 / 0.04) 25%, transparent 25%, transparent 75%, rgb(255 255 255 / 0.04) 75%)",
  backgroundPosition: "0 0, 8px 8px",
  backgroundSize: "16px 16px",
} as const;

function formatBytes(byteLength: number): string {
  if (byteLength < 1024) return `${byteLength} B`;
  if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`;
  return `${(byteLength / 1024 / 1024).toFixed(1)} MB`;
}

/** 图片文件 pane：统一路径工具行 + 黑曜石棋盘格居中预览。 */
export function ImageFilePane({
  filePath,
  fileName,
  projectPath,
}: {
  filePath: string;
  fileName: string;
  projectPath: string;
}) {
  const [decodeFailed, setDecodeFailed] = useState(false);
  const preview = useQuery({
    queryKey: ["image-preview", projectPath, filePath],
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      setDecodeFailed(false);
      return invoke<ImagePreviewData>("read_image_preview", { path: filePath, projectPath });
    },
  });

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-background">
      <FilePaneHeader
        projectPath={projectPath}
        filePath={filePath}
        meta={
          preview.data ? `${preview.data.mimeType} · ${formatBytes(preview.data.byteLength)}` : null
        }
      />

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {preview.isPending && (
          <div
            className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground"
            role="status"
          >
            <Loader2 className="size-icon-md text-primary motion-safe:animate-spin" aria-hidden />
            正在读取图片…
          </div>
        )}
        {(preview.isError || decodeFailed) && !preview.isPending && (
          <EmptyState
            className="h-full"
            icon={<AlertCircle className="text-destructive" />}
            title="图片预览不可用"
            description={preview.isError ? String(preview.error) : "无法解码该图片内容"}
            action={
              <Button variant="outline" size="sm" onClick={() => void preview.refetch()}>
                重试加载
              </Button>
            }
          />
        )}
        {!preview.isPending && !preview.isError && !decodeFailed && preview.data && (
          <div
            className="chat-scroll flex h-full items-center justify-center overflow-auto bg-surface p-6"
            style={CHECKERBOARD_STYLE}
          >
            <img
              src={preview.data.dataUrl}
              alt={fileName}
              draggable={false}
              onError={() => setDecodeFailed(true)}
              className="max-h-full max-w-full rounded-sm border border-border-subtle bg-surface object-contain shadow-sm"
            />
          </div>
        )}
      </div>
    </div>
  );
}
