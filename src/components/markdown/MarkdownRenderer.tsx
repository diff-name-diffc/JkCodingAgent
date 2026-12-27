import { lazy, memo, Suspense } from "react";
import type { MarkdownRendererProps } from "../chat/markdown-renderer";
import { cn } from "../../lib/cn";

const StreamdownMarkdownRenderer = lazy(() =>
  import("../chat/markdown-renderer").then((module) => ({ default: module.MarkdownRenderer })),
);

export type { MarkdownRendererProps };

/** 首条正文出现后才加载 Streamdown，保留流式、代码运行及文档预览选项。 */
export const MarkdownRenderer = memo(function MarkdownRenderer(props: MarkdownRendererProps) {
  return (
    <Suspense
      fallback={
        <div
          className={cn(
            "ai-streamdown text-md text-foreground",
            props.variant === "document" ? "leading-content" : "leading-7",
            props.className,
          )}
        >
          <pre className="whitespace-pre-wrap break-words font-sans">{props.content}</pre>
        </div>
      }
    >
      <StreamdownMarkdownRenderer {...props} />
    </Suspense>
  );
});
