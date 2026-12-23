import { useState } from "react";
import { AlertCircle } from "lucide-react";

function formatBytes(byteLength: number): string {
  if (byteLength < 1024) return `${byteLength} B`;
  if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`;
  return `${(byteLength / 1024 / 1024).toFixed(1)} MB`;
}

const CHECKERBOARD_STYLE = {
  backgroundImage:
    "linear-gradient(45deg, rgb(128 128 128 / 0.1) 25%, transparent 25%, transparent 75%, rgb(128 128 128 / 0.1) 75%), linear-gradient(45deg, rgb(128 128 128 / 0.1) 25%, transparent 25%, transparent 75%, rgb(128 128 128 / 0.1) 75%)",
  backgroundPosition: "0 0, 8px 8px",
  backgroundSize: "16px 16px",
} as const;

export function ImagePreviewPane({
  src,
  fileName,
  mimeType,
  byteLength,
}: {
  src: string;
  fileName: string;
  mimeType: string;
  byteLength: number;
}) {
  const [loadError, setLoadError] = useState(false);

  if (loadError) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-2.5 text-xs text-muted-foreground"
        role="alert"
      >
        <AlertCircle className="size-6 text-destructive" strokeWidth={1.5} aria-hidden="true" />
        <span>图片预览不可用</span>
      </div>
    );
  }

  return (
    <div
      className="chat-scroll flex h-full items-center justify-center overflow-auto bg-surface p-6"
      style={CHECKERBOARD_STYLE}
    >
      <div className="flex max-w-full flex-col items-center gap-2.5">
        <img
          src={src}
          alt={fileName}
          draggable={false}
          onError={() => setLoadError(true)}
          className="max-h-full max-w-full rounded border border-border-subtle bg-surface object-contain"
        />
        <div className="font-mono text-[11px] text-muted-foreground">
          {mimeType} · {formatBytes(byteLength)}
        </div>
      </div>
    </div>
  );
}
