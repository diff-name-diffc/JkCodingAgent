import { memo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { chatImageId } from "../../lib/chat-images";
import { cn } from "../../lib/cn";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog";

const CHAT_IMAGE_PROTOCOL = "chat-image://";

function imageSource(src: string) {
  if (src.startsWith(CHAT_IMAGE_PROTOCOL)) {
    return convertFileSrc(src.slice(CHAT_IMAGE_PROTOCOL.length), "chat-image");
  }
  if (src.startsWith("/") || src.startsWith("file://")) {
    const id = chatImageId(src.replace(/^file:\/\//, ""));
    return id ? convertFileSrc(id, "chat-image") : null;
  }
  return src;
}

interface MarkdownImageProps {
  src?: string;
  alt?: string;
  variant?: "full" | "thumb";
  /** 填满固定尺寸缩略图槽位（输入框附件预览）。 */
  fill?: boolean;
}

export const MarkdownImage = memo(function MarkdownImage({
  src,
  alt,
  variant = "full",
  fill = false,
}: MarkdownImageProps) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const description = alt?.trim() || "图片预览";
  if (!src) return null;
  const resolvedSrc = imageSource(src);
  if (!resolvedSrc || failedSrc === resolvedSrc) {
    return (
      <span
        className={cn(
          "my-1 inline-flex min-h-20 items-center justify-center rounded-lg border border-dashed border-border bg-muted/50 px-4 text-xs text-muted-foreground",
          variant === "full" ? "w-full" : "w-56",
        )}
        title={src}
      >
        图片加载失败
      </span>
    );
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className={cn(
            "group relative my-1 inline-block max-w-full cursor-zoom-in overflow-hidden rounded-lg border border-border-subtle bg-muted/40 align-middle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            fill
              ? "m-0 size-full rounded-none border-0"
              : variant === "full"
                ? "block w-full"
                : "w-auto",
          )}
          aria-label={`放大查看图片${alt ? `：${alt}` : ""}`}
          title="点击放大"
        >
          <img
            src={resolvedSrc}
            alt={alt || ""}
            loading={variant === "full" ? "lazy" : "eager"}
            decoding="async"
            onError={() => setFailedSrc(resolvedSrc)}
            className={cn(
              "block object-contain motion-safe:transition-opacity group-hover:opacity-95",
              fill
                ? "size-full max-h-none max-w-none object-cover"
                : variant === "full"
                  ? "max-h-image-inline w-auto max-w-full"
                  : "max-h-48 w-auto max-w-full",
            )}
          />
        </button>
      </DialogTrigger>
      <DialogContent size="preview" showCloseButton aria-describedby={undefined}>
        <DialogHeader className="min-h-14 shrink-0 justify-center pr-16 pointer-coarse:min-h-16">
          <DialogTitle className="truncate">{description}</DialogTitle>
        </DialogHeader>
        <img
          src={resolvedSrc}
          alt={alt || ""}
          decoding="async"
          className="min-h-0 max-h-image-viewport w-full object-contain"
        />
      </DialogContent>
    </Dialog>
  );
});
