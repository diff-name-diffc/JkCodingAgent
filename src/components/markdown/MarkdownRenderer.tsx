import { lazy, memo, Suspense } from "react";
import type { MarkdownRendererProps as StreamdownMarkdownProps } from "../chat/markdown-renderer";

const StreamdownMarkdownRenderer = lazy(() =>
  import("../chat/markdown-renderer").then((module) => ({ default: module.MarkdownRenderer })),
);

export type MarkdownRendererProps = Pick<StreamdownMarkdownProps, "content" | "variant">;

/** Static document / explanation entry sharing the single Streamdown renderer. */
export const MarkdownRenderer = memo(function MarkdownRenderer(props: MarkdownRendererProps) {
  return (
    <Suspense
      fallback={
        <div className="ai-streamdown text-[15px] leading-7 text-foreground">
          <pre className="whitespace-pre-wrap break-words font-sans">{props.content}</pre>
        </div>
      }
    >
      <StreamdownMarkdownRenderer {...props} streaming={false} />
    </Suspense>
  );
});
