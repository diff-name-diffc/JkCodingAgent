import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { Bot, Loader2, TriangleAlert } from "lucide-react";
import { useIsDarkTheme } from "../../hooks/useIsDarkTheme";
import { useDockedBrowserPanel } from "../../hooks/useDockedBrowserPanel";
import { ErrorBoundary } from "../ErrorBoundary";
import { Button } from "../ui/button";
import { cn } from "../../lib/cn";
import { useSplitterKeyboard } from "../../hooks/use-splitter-keyboard";
import { resolveCanvasTheme } from "./architecture-theme";
import type { CanvasBlockInfo } from "./canvas-block-info";
import { EMPTY_CANVAS_SCENE, type CanvasScene } from "./canvas-files";
import { CanvasFileBar } from "./CanvasFileBar";
import { CanvasNameDialog } from "./CanvasNameDialog";
import { useCanvasDocument } from "./use-canvas-document";
import { useArchitectureChat } from "./chat/useArchitectureChat";
import { ArchitectureChatPanel } from "./chat/ArchitectureChatPanel";
import { ARCH_CHAT_WIDTH_KEY } from "./chat/architecture-chat-prefs";

/**
 * 画布阻断面板：渲染崩溃（ErrorBoundary 捕获）时替代「画布无声消失」，
 * 展示报错与堆栈，可重试重挂载。
 */
function CanvasBlockedPanel({
  info,
  onRetry,
  onShown,
}: {
  info: CanvasBlockInfo;
  onRetry?: () => void;
  onShown?: (info: CanvasBlockInfo) => void;
}) {
  useEffect(() => {
    onShown?.(info);
  }, [info, onShown]);

  return (
    <div className="chat-scroll absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 overflow-y-auto bg-sidebar px-6 py-8 text-center">
      <span className="flex size-11 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
        <TriangleAlert className="size-5" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold text-foreground">画布渲染崩溃</p>
      <p className="max-w-xl break-words text-xs leading-5 text-muted-foreground" role="alert">
        {info.message || "未知渲染错误"}
      </p>
      {info.stack ? (
        <pre className="chat-scroll max-h-36 w-full max-w-xl overflow-auto rounded-lg border border-border-subtle bg-card p-3 text-left font-mono text-2xs leading-5 text-muted-foreground whitespace-pre-wrap break-all">
          {info.stack}
        </pre>
      ) : null}
      {onRetry ? (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          重新加载画布
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Excalidraw 画布壳：initialData 随 epoch（画板切换/崩溃重载）更换并重挂载，
 * onChange 原样上抛（elements/appState/files，父级负责防抖落盘）。
 */
const ArchitectureCanvas = memo(function ArchitectureCanvas({
  epoch,
  scene,
  onApi,
  onBlockState,
  onSceneChange,
}: {
  epoch: number;
  scene: CanvasScene;
  onApi: (api: ExcalidrawImperativeAPI | null) => void;
  onBlockState: (info: CanvasBlockInfo | null) => void;
  onSceneChange: (
    elements: readonly ExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) => void;
}) {
  const dark = useIsDarkTheme();

  // scene 引用仅随画板切换/崩溃重载更换（父级与 epoch 同步替换），
  // 以此memo即可；key={epoch} 驱动 Excalidraw 重挂载完成完整回显。
  const initialData = useMemo(
    () => ({ elements: scene.elements, appState: scene.appState, files: scene.files }),
    [scene],
  );

  const handleApi = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      onApi(api);
      onBlockState(null);
      const elements = api.getSceneElements();
      // 恢复的场景首次挂载时适配视口（空画布 scrollToContent 无意义）。
      if (elements.length > 0) api.scrollToContent(elements, { fitToContent: true });
    },
    [onApi, onBlockState],
  );

  return (
    <div className="relative h-full w-full min-h-0 min-w-0">
      <Excalidraw
        key={epoch}
        initialData={initialData}
        excalidrawAPI={handleApi}
        // theme prop 是响应式的（内部 updateScene），切换主题不重建画布。
        theme={resolveCanvasTheme(dark)}
        langCode="zh-CN"
        onChange={onSceneChange}
      />
    </div>
  );
});

export interface ArchitectureViewProps {
  /** 保活隐藏时为 false（外层 visibility:hidden 隐藏画布与助手）。 */
  visible?: boolean;
}

export function ArchitectureView({ visible = true }: ArchitectureViewProps) {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  /** 画布渲染阻断原因（ErrorBoundary 捕获的崩溃信息）。 */
  const blockInfoRef = useRef<CanvasBlockInfo | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const [shapeCount, setShapeCount] = useState(0);
  const doc = useCanvasDocument();

  const handleApi = useCallback((api: ExcalidrawImperativeAPI | null) => {
    apiRef.current = api;
  }, []);
  const getCanvasApi = useCallback(() => apiRef.current, []);
  // 阻断原因首写生效；挂载成功清空
  const handleBlockState = useCallback((info: CanvasBlockInfo | null) => {
    if (info === null) {
      blockInfoRef.current = null;
      return;
    }
    blockInfoRef.current ??= info;
  }, []);
  const queueSceneSave = doc.handleSceneChange;
  const handleSceneChange = useCallback(
    (elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      setShapeCount((prev) => (prev === elements.length ? prev : elements.length));
      queueSceneSave({ elements, appState, files });
    },
    [queueSceneSave],
  );

  // ── Ctrl/Cmd+S 显式保存 ──────────────────────────────────────────
  const [saveNameDialogOpen, setSaveNameDialogOpen] = useState(false);
  /** 窗口级快捷键监听器注册一次，经 ref 读最新画板身份。 */
  const saveStateRef = useRef<{ ready: boolean; canvasId: string | null }>({
    ready: false,
    canvasId: null,
  });
  const { ready: docReady, current: docCurrent } = doc;
  useEffect(() => {
    saveStateRef.current = { ready: docReady, canvasId: docCurrent.id };
  }, [docReady, docCurrent]);

  /** 显式保存以画布实时快照为准（不依赖防抖待保存状态）。 */
  const snapshotScene = useCallback((): CanvasScene => {
    const api = apiRef.current;
    if (!api) return EMPTY_CANVAS_SCENE;
    return {
      elements: api.getSceneElements(),
      appState: api.getAppState(),
      files: api.getFiles(),
    };
  }, []);

  const saveNow = doc.saveNow;
  // capture 阶段抢在 Excalidraw/浏览器默认行为前；仅在架构视图可见（或焦点
  // 在视图内）时接管——视图保活隐藏后不劫持全局快捷键。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!visible) return;
      if ((event.key !== "s" && event.key !== "S") || (!event.ctrlKey && !event.metaKey)) return;
      const shell = shellRef.current;
      const target = event.target as HTMLElement | null;
      const inShell = Boolean(target && shell?.contains(target));
      const shellVisible =
        shell && typeof shell.checkVisibility === "function"
          ? shell.checkVisibility({ checkVisibilityCSS: true })
          : false;
      if (!inShell && !shellVisible) return;
      event.preventDefault();
      event.stopPropagation();
      if (!saveStateRef.current.ready) return;
      if (saveStateRef.current.canvasId === null) setSaveNameDialogOpen(true);
      else void saveNow(undefined, snapshotScene());
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [visible, saveNow, snapshotScene]);

  const chat = useArchitectureChat({ getCanvasApi });

  // 助手默认宽像素锚定 360（允许区间 320–400px），避免大视口按比例漂移过宽挤占画布。
  const {
    effectiveWidth,
    handleResizeStart,
    commitWidth: commitChatWidth,
    getWidthBounds: getChatWidthBounds,
    getDefaultWidth: getDefaultChatWidth,
  } = useDockedBrowserPanel(ARCH_CHAT_WIDTH_KEY, {
    minWidth: 320,
    defaultWidthPx: 360,
    maxRatio: 0.6,
  });

  const collapsed = chat.prefs.collapsed;
  const chatResizerKeyboard = useSplitterKeyboard({
    orientation: "vertical",
    mode: "px",
    invert: true,
    ariaLabel: "方向键调整架构助手面板宽度，双击恢复默认",
    getValue: () => effectiveWidth,
    getBounds: getChatWidthBounds,
    getDefaultValue: getDefaultChatWidth,
    onCommit: commitChatWidth,
  });

  const [shellWidth, setShellWidth] = useState(() => Math.max(0, window.innerWidth - 72));
  const [compactPane, setCompactPane] = useState<"canvas" | "chat">("canvas");

  useEffect(() => {
    const el = shellRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => setShellWidth(el.getBoundingClientRect().width);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const isCompactShell = (shellWidth > 0 ? shellWidth : window.innerWidth - 72) < 640;

  const chatForPanel = useMemo(
    () => ({
      ...chat,
      updatePrefs: (next: Parameters<typeof chat.updatePrefs>[0]) => {
        if (
          isCompactShell &&
          next &&
          typeof next === "object" &&
          "collapsed" in next &&
          next.collapsed === true
        ) {
          setCompactPane("canvas");
          return;
        }
        chat.updatePrefs(next);
      },
    }),
    [chat, isCompactShell],
  );

  return (
    <div
      ref={shellRef}
      className={cn(
        "relative flex h-full min-h-0 min-w-0 w-full flex-1 overflow-hidden bg-background",
        isCompactShell ? "flex-col" : "flex-row",
      )}
    >
      {isCompactShell && (
        <div
          className="flex h-11 shrink-0 items-center justify-center gap-1 border-b border-border-subtle bg-sidebar px-3"
          role="tablist"
          aria-label="架构视图切换"
        >
          {(["canvas", "chat"] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={compactPane === key}
              onClick={() => setCompactPane(key)}
              className={cn(
                "h-8 rounded-md px-5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                compactPane === key
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {key === "canvas" ? "画布" : "助手"}
            </button>
          ))}
        </div>
      )}
      <div
        className={cn(
          "relative flex min-h-0 min-w-0 flex-1 overflow-hidden",
          isCompactShell && compactPane !== "canvas" && "hidden",
        )}
      >
        {doc.ready ? (
          <>
            <ErrorBoundary
              label="架构画布"
              fallback={(error, reset) => (
                <CanvasBlockedPanel
                  info={{ kind: "crash", message: error.message, stack: error.stack }}
                  onRetry={() => {
                    reset();
                    void doc.reloadCurrent();
                  }}
                  onShown={handleBlockState}
                />
              )}
            >
              <ArchitectureCanvas
                epoch={doc.epoch}
                scene={doc.initialScene}
                onApi={handleApi}
                onBlockState={handleBlockState}
                onSceneChange={handleSceneChange}
              />
            </ErrorBoundary>
            <CanvasFileBar
              current={doc.current}
              canvases={doc.canvases}
              onOpen={(canvasId) => void doc.openCanvas(canvasId)}
              onCreate={() => void doc.createCanvas()}
              onRename={(name) => void doc.renameCanvas(name)}
              onDelete={(canvasId) => void doc.deleteCanvas(canvasId)}
            />
            <CanvasNameDialog
              open={saveNameDialogOpen}
              title="保存画板"
              initialName={doc.current.name}
              onCancel={() => setSaveNameDialogOpen(false)}
              onSubmit={(name) => {
                setSaveNameDialogOpen(false);
                void doc.saveNow(name, snapshotScene());
              }}
            />
          </>
        ) : (
          <div
            className="absolute inset-0 flex items-center justify-center gap-2 bg-sidebar text-xs text-muted-foreground"
            role="status"
          >
            <Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" />
            正在加载画板…
          </div>
        )}
      </div>

      {!isCompactShell && collapsed ? (
        <button
          type="button"
          className="flex w-11 shrink-0 flex-col items-center gap-2.5 border-l border-border-subtle bg-sidebar py-3 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          onClick={() => chat.updatePrefs({ collapsed: false })}
          title="展开架构助手"
          aria-label="展开架构助手"
        >
          <Bot className="size-4 text-primary" strokeWidth={1.8} aria-hidden="true" />
          <span className="text-xs tracking-widest [writing-mode:vertical-rl]" aria-hidden="true">
            架构助手
          </span>
        </button>
      ) : (
        <>
          {!isCompactShell && (
            <div
              {...chatResizerKeyboard}
              onMouseDown={handleResizeStart}
              className="group relative z-10 w-2 shrink-0 cursor-col-resize touch-none bg-sidebar focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border-subtle group-hover:bg-primary group-focus-visible:bg-primary"
              />
            </div>
          )}
          <aside
            aria-label="架构助手面板"
            className={cn(
              "flex h-full min-h-0 shrink-0 flex-col overflow-hidden border-l border-border-subtle bg-background",
              isCompactShell && "w-full flex-1 border-l-0",
              isCompactShell && compactPane !== "chat" && "hidden",
            )}
            style={isCompactShell ? undefined : { width: effectiveWidth }}
          >
            <ArchitectureChatPanel chat={chatForPanel} canvasShapeCount={shapeCount} />
          </aside>
        </>
      )}
    </div>
  );
}
