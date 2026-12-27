import { memo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

const CHAT_IMAGE_PROTOCOL = "chat-image://";

function isLocalImagePath(src: string): boolean {
  return src.startsWith("/") || src.startsWith("file://");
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
  const [isEnlarged, setIsEnlarged] = useState(false);
  const [failed, setFailed] = useState(false);
  const description = alt?.trim() || "图片预览";

  let resolvedSrc = "";
  if (src?.startsWith(CHAT_IMAGE_PROTOCOL)) {
    resolvedSrc = convertFileSrc(src.slice(CHAT_IMAGE_PROTOCOL.length), "chat-image");
  } else if (src && isLocalImagePath(src)) {
    let path = src.startsWith("file://") ? src.slice("file://".length) : src;
    try {
      path = decodeURIComponent(path);
    } catch {
      // Keep the raw path when it is not percent-encoded.
    }
    resolvedSrc = convertFileSrc(path);
  } else if (src) {
    resolvedSrc = src;
  }

  if (!resolvedSrc) return null;

  if (failed) {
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
    <>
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
        onClick={() => setIsEnlarged(true)}
        aria-label={`放大查看图片${alt ? `：${alt}` : ""}`}
        title="点击放大"
      >
        <img
          src={resolvedSrc}
          alt={alt || ""}
          loading={variant === "full" ? "lazy" : "eager"}
          decoding="async"
          onError={() => setFailed(true)}
          className={cn(
            "block object-contain transition-opacity group-hover:opacity-95",
            fill
              ? "size-full max-h-none max-w-none object-cover"
              : variant === "full"
                ? "max-h-image-inline w-auto max-w-full"
                : "max-h-48 w-auto max-w-full",
          )}
        />
      </button>

      <Dialog open={isEnlarged} onOpenChange={setIsEnlarged}>
        <DialogContent
          overlayClassName="bg-overlay backdrop-blur-sm"
          size="preview"
          className="overflow-visible border-0 bg-transparent p-0 shadow-none focus:outline-none"
          aria-describedby="image-lightbox-hint"
        >
          <DialogTitle className="sr-only">{description}</DialogTitle>
          <DialogDescription id="image-lightbox-hint" className="sr-only">
            图片大图预览，按 Escape 或点击遮罩关闭
          </DialogDescription>
          <div className="relative mx-auto w-fit max-w-full">
            <img
              src={resolvedSrc}
              alt={alt || ""}
              decoding="async"
              className="max-h-image-viewport w-auto max-w-full rounded-lg object-contain shadow-lg"
            />
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute right-3 top-3 bg-popover/95 shadow-xs"
              aria-label="关闭大图预览"
              onClick={() => setIsEnlarged(false)}
            >
              <X />
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
});
