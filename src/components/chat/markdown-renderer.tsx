import { createContext, memo, useContext, useMemo, useState, type ComponentProps } from "react";
import { Play, RotateCcw } from "lucide-react";
import {
  CodeBlock,
  CodeBlockCopyButton,
  Streamdown,
  type Components,
  type CustomRendererProps,
} from "streamdown";
import { createMathPlugin } from "@streamdown/math";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import "streamdown/styles.css";
import "katex/dist/katex.min.css";
import type { PythonCodeRunRecord, PythonRunnerBinding } from "../../types";
import { cn } from "../../lib/cn";
import { stableHash } from "../../lib/stable-hash";

import { normalizeMarkdownMath } from "../../lib/normalize-math";
import { toast } from "../Toast";
import { MarkdownImage } from "../markdown/MarkdownImage";
import { MarkdownLink } from "../markdown/MarkdownLink";
import { markdownSafeSchema, markdownUrlTransform } from "../markdown/sanitize-schema";
import { useDeferredContent } from "../markdown/use-deferred-content";
import { StatusPill } from "../detail/StatusPill";
import { useKatexCopy } from "./katex-copy";
import { createChatCodePlugin } from "./shiki-code-plugin";
import { createLazyMermaidPlugin } from "./lazy-mermaid-plugin";
import { markdownTableComponents } from "./markdown-table";

/**
 * 应用统一的 Streamdown Markdown 渲染器：支持流式分块 memo、GFM 表格、KaTeX、
 * Mermaid、按需 Shiki 语言高亮、图片/安全链接与 Python 代码块运行。
 * 排版基类为 .ai-streamdown，表格与代码块使用共享语义组件。
 */

export interface MarkdownRendererProps {
  content: string;
  streaming?: boolean;
  messageId?: string;
  pythonRunner?: PythonRunnerBinding;
  className?: string;
  /** document 提供文件预览更宽松的段落与标题尺度。 */
  variant?: "chat" | "document";
}

/** 无围栏时跳过代码块索引（python 运行记录映射用不到）。 */
function hasCodeFence(content: string): boolean {
  return content.includes("```") || content.includes("~~~");
}

/**
 * 消息内每个围栏代码块的序号索引：按代码哈希取首次出现序号（相同代码块共享
 * 运行记录），序号对应 python_code_runs 表主键中的 code_block_index。
 */
function indexCodeBlocks(content: string): Map<string, number> {
  const indexByHash = new Map<string, number>();
  let fenceMarker: string | null = null;
  let blockLines: string[] = [];
  let blockIndex = 0;

  for (const line of content.split("\n")) {
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fenceMarker) {
        fenceMarker = marker;
        blockLines = [];
      } else if (marker[0] === fenceMarker[0] && marker.length >= fenceMarker.length) {
        const hash = stableHash(blockLines.join("\n"));
        if (!indexByHash.has(hash)) {
          indexByHash.set(hash, blockIndex);
        }
        blockIndex += 1;
        fenceMarker = null;
        blockLines = [];
      }
      continue;
    }
    if (fenceMarker) {
      blockLines.push(line);
    }
  }
  return indexByHash;
}

const EMPTY_CODE_INDEX: Map<string, number> = new Map();

interface PythonRunContextValue {
  messageId?: string;
  streaming: boolean;
  pythonRunner?: PythonRunnerBinding;
  codeIndexByHash: Map<string, number>;
}

const PythonRunContext = createContext<PythonRunContextValue>({
  streaming: false,
  codeIndexByHash: new Map(),
});

function InlineRunOutput({ record }: { record: PythonCodeRunRecord }) {
  const stdout = record.stdout?.trim();
  const stderr = record.stderr?.trim();
  const isRunning = record.status === "running";

  if (!stdout && !stderr) {
    if (isRunning) {
      return (
        <div
          className="my-2 flex items-center gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 font-mono text-xs text-muted-foreground"
          role="status"
        >
          <span
            className="size-icon-xs motion-safe:animate-spin rounded-full border-2 border-border border-t-primary motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span>运行中…</span>
        </div>
      );
    }
    return null;
  }

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-border-subtle bg-surface text-xs leading-5">
      {stdout && (
        <pre className="m-0 overflow-x-auto px-3 py-2 whitespace-pre-wrap break-words">
          <code className="font-mono text-foreground">{stdout}</code>
        </pre>
      )}
      {stderr && (
        <pre
          className={cn(
            "m-0 overflow-x-auto px-3 py-2 whitespace-pre-wrap break-words",
            stdout && "border-t border-destructive/20",
          )}
        >
          <code className="font-mono text-destructive">{stderr}</code>
        </pre>
      )}
    </div>
  );
}

/**
 * 代码块复制失败提示。streamdown 内置复制按钮的写入走全局
 * navigator.clipboard 兜底链（见 lib/clipboard-fallback.ts），失败时
 * 默认静默——用户点不出任何反馈，这里把失败显式 toast 出来。
 */
function notifyCodeCopyError(error: Error): void {
  toast.warning(`复制代码失败：${error.message}`);
}

/** Python 代码块：Streamdown CodeBlock 外加运行入口、状态徽标与内联运行输出。 */
function PythonCodeRenderer({ code, isIncomplete, language }: CustomRendererProps) {
  const { messageId, streaming, pythonRunner, codeIndexByHash } = useContext(PythonRunContext);
  const codeHash = stableHash(code);
  const codeBlockIndex = codeIndexByHash.get(codeHash) ?? 0;
  const record = messageId ? (pythonRunner?.records[`${messageId}:${codeHash}`] ?? null) : null;
  const canRun = !streaming && !isIncomplete && Boolean(messageId) && Boolean(pythonRunner?.onRun);
  const isRunning = record?.status === "running";

  return (
    <>
      <CodeBlock code={code} language={language} isIncomplete={isIncomplete}>
        {record &&
          (pythonRunner?.onInspect && messageId ? (
            <button
              type="button"
              className="inline-flex h-control-xs cursor-pointer items-center rounded-full pointer-coarse:min-h-control-touch pointer-coarse:min-w-control-touch pointer-coarse:justify-center focus-visible:outline-2 focus-visible:outline-ring"
              aria-label="查看 Python 运行详情"
              title="查看 Python 运行详情"
              onClick={() =>
                pythonRunner.onInspect?.({ messageId, codeBlockIndex, code, codeHash })
              }
            >
              <StatusPill domain="python" status={record.status} />
            </button>
          ) : (
            <StatusPill domain="python" status={record.status} />
          ))}
        {canRun && !isRunning && (
          <button
            type="button"
            className="inline-flex h-control-xs cursor-pointer items-center gap-1 rounded-xs px-2 text-2xs font-medium text-foreground-secondary hover:bg-surface-hover hover:text-foreground pointer-coarse:min-h-control-touch pointer-coarse:min-w-control-touch pointer-coarse:justify-center focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() =>
              pythonRunner?.onRun?.({ messageId: messageId!, codeBlockIndex, code, codeHash })
            }
            title={record ? "重新运行 Python 代码" : "运行 Python 代码"}
          >
            {record ? (
              <RotateCcw className="size-icon-xs" aria-hidden="true" />
            ) : (
              <Play className="size-icon-xs" aria-hidden="true" />
            )}
            {record ? "重跑" : "运行"}
          </button>
        )}
        {/* streamdown 把 CodeBlockCopyButtonProps 声明为与 <button> 原生 props 的
            交叉类型，onError 与原生错误事件 handler 类型冲突（运行时仅调用
            自定义回调），这里以目标类型断言绕开。 */}
        <CodeBlockCopyButton
          onError={notifyCodeCopyError as ComponentProps<typeof CodeBlockCopyButton>["onError"]}
        />
      </CodeBlock>
      {record && <InlineRunOutput record={record} />}
    </>
  );
}

// 模块级常量：避免 memo 化的 <Streamdown> 在重渲染时收到新引用。
const codePlugin = createChatCodePlugin();
// mermaid 首个图出现时按需加载（lazy-mermaid-plugin.ts），核心包不进聊天 chunk。
const lazyMermaid = createLazyMermaidPlugin();
// 默认的 `math` 预设关闭了单 `$` 行内公式（防货币误解析），模型输出普遍
// 使用 `$…$`，这里显式开启。
const mathPlugin = createMathPlugin({ singleDollarTextMath: true });
const streamdownPlugins = {
  code: codePlugin,
  math: mathPlugin,
  mermaid: lazyMermaid,
  renderers: [{ language: ["python", "py"], component: PythonCodeRenderer }],
};
// streamdown 的 rehypePlugins prop 会整体替换默认插件链（raw → sanitize →
// harden）。自定义链自带 rehypeRaw（缺失时 raw HTML 会被降级为纯文本），并用
// markdownSafeSchema 替代默认 schema 以放行 chat-image:// 等内部图片协议；
// 不引入默认全放行的 rehype-harden，由 sanitize 承担 URL/标签白名单闸门。
// 升级 streamdown 时需复核其默认插件组成与 schema 假设。
type StreamdownRehypePlugins = NonNullable<
  React.ComponentProps<typeof Streamdown>["rehypePlugins"]
>;
const streamdownRehypePlugins = [
  rehypeRaw,
  [rehypeSanitize, markdownSafeSchema],
] as unknown as StreamdownRehypePlugins;
const streamdownComponents: Components = {
  img: ({ src, alt }) => <MarkdownImage src={src} alt={alt} />,
  a: MarkdownLink as NonNullable<Components["a"]>,
  ...markdownTableComponents,
};
const streamdownControls = {
  // copy 传对象而非 true：保持按钮可见的同时挂上失败回调（boolean 时
  // streamdown 不透传 onCopy/onError，失败会静默落空）。
  code: { copy: { onError: notifyCodeCopyError }, download: false },
  table: false,
} as const;
const streamdownLinkSafety = { enabled: false } as const;
const DOCUMENT_PROSE_CLASS =
  "text-md leading-content [&_h1]:text-2xl [&_h2]:text-xl [&_h3]:text-lg";
export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  streaming = false,
  messageId,
  pythonRunner,
  className,
  variant = "chat",
}: MarkdownRendererProps) {
  // 已经开始流式渲染的正文继续使用同一分块树；只关闭动画与光标。
  // 切换为 static 会替换整段 DOM，工具轮切换时会丢失正在阅读的选区。
  const [startedStreaming] = useState(streaming);
  const { effectiveContent, deferred } = useDeferredContent(content, streaming);
  const normalizedContent = useMemo(
    () => (deferred ? effectiveContent : normalizeMarkdownMath(effectiveContent)),
    [effectiveContent, deferred],
  );
  const codeIndexByHash = useMemo(
    () =>
      deferred || !hasCodeFence(normalizedContent)
        ? EMPTY_CODE_INDEX
        : indexCodeBlocks(normalizedContent),
    [normalizedContent, deferred],
  );
  const pythonRunContext = useMemo<PythonRunContextValue>(
    () => ({ messageId, streaming, pythonRunner, codeIndexByHash }),
    [messageId, streaming, pythonRunner, codeIndexByHash],
  );
  const { containerProps: katexCopyProps, menuElement: katexCopyMenu } = useKatexCopy();

  if (deferred) {
    // 大文本首帧降级：先出纯文本让列表可滚动，rAF 后切换完整渲染。
    return (
      <div
        className={cn(
          "ai-streamdown text-foreground",
          variant === "document" ? DOCUMENT_PROSE_CLASS : "text-md leading-7",
          className,
        )}
      >
        <pre className="whitespace-pre-wrap break-words">{effectiveContent}</pre>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "ai-streamdown text-foreground",
        variant === "document" ? DOCUMENT_PROSE_CLASS : "text-md leading-7",
        className,
      )}
      {...katexCopyProps}
    >
      <PythonRunContext.Provider value={pythonRunContext}>
        <Streamdown
          mode={streaming || startedStreaming ? "streaming" : "static"}
          isAnimating={streaming}
          caret={streaming ? "block" : undefined}
          plugins={streamdownPlugins}
          rehypePlugins={streamdownRehypePlugins}
          components={streamdownComponents}
          controls={streamdownControls}
          linkSafety={streamdownLinkSafety}
          urlTransform={markdownUrlTransform}
        >
          {normalizedContent}
        </Streamdown>
      </PythonRunContext.Provider>
      {katexCopyMenu}
    </div>
  );
});
