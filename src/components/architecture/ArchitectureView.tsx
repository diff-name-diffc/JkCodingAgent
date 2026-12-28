import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { FilePlus2, Loader2, PanelRightOpen, Save } from "lucide-react";
import { useDockedPanel } from "../../hooks/use-docked-panel";
import { cn } from "../../lib/cn";
import { ErrorBoundary } from "../ErrorBoundary";
import { Button } from "../ui/button";
import { ChoiceGroup } from "../ui/choice-group";
import { EmptyState } from "../ui/empty-state";
import type { CanvasScene } from "./canvas-files";
import { CanvasFileBar } from "./CanvasFileBar";
import { CanvasNameDialog } from "./CanvasNameDialog";
import { useCanvasDocument } from "./use-canvas-document";
import { useArchitectureChat } from "./chat/useArchitectureChat";
import { ArchitectureChatPanel } from "./chat/ArchitectureChatPanel";

const EXCALIDRAW_UI_OPTIONS = {
  canvasActions: {
    toggleTheme: false,
    changeViewBackgroundColor: false,
  },
} as const;

const ArchitectureCanvas = memo(function ArchitectureCanvas({
  apiRef,
  getScene,
  onChange,
}: {
  apiRef: RefObject<ExcalidrawImperativeAPI | null>;
  getScene: () => CanvasScene;
  onChange: (
    elements: readonly ExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) => void;
}) {
  // 每次切换画板或重试渲染只取一次最新内容，不用每次笔画触发 React 重渲染。
  const [scene] = useState(getScene);
  const onApi = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      apiRef.current = api;
      const elements = api.getSceneElements();
      if (elements.length) api.scrollToContent(elements, { fitToContent: true });
    },
    [apiRef],
  );

  return (
    <Excalidraw
      initialData={scene}
      excalidrawAPI={onApi}
      theme="light"
      langCode="zh-CN"
      UIOptions={EXCALIDRAW_UI_OPTIONS}
      onChange={onChange}
    />
  );
});

export function ArchitectureView({ visible }: { visible: boolean }) {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const [shapeCount, setShapeCount] = useState(0);
  const doc = useCanvasDocument();
  const { handleSceneChange } = doc;
  const onChange = useCallback(
    (elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      setShapeCount(elements.filter((element) => !element.isDeleted).length);
      handleSceneChange({ elements, appState, files });
    },
    [handleSceneChange],
  );

  const [nameDialog, setNameDialog] = useState(false);
  const chat = useArchitectureChat(apiRef);
  const { width, separator, compact } = useDockedPanel("assistant", shellRef);
  const [pane, setPane] = useState<"canvas" | "chat">("canvas");
  const showChat = compact ? pane === "chat" : !chat.prefs.collapsed;
  const showCanvas = !compact || pane === "canvas";
  const save = () =>
    doc.current.id || doc.status === "error" ? void doc.saveNow() : setNameDialog(true);
  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      !visible ||
      !showCanvas ||
      !doc.epoch ||
      doc.busy ||
      event.key.toLowerCase() !== "s" ||
      !(event.ctrlKey || event.metaKey) ||
      document.querySelector('[role="dialog"]')
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    save();
  });

  useEffect(() => {
    window.addEventListener("keydown", onShortcut, true);
    return () => window.removeEventListener("keydown", onShortcut, true);
  }, []);

  return (
    <div
      ref={shellRef}
      className={cn(
        "flex h-full min-h-0 w-full min-w-0 overflow-hidden bg-background",
        compact && "flex-col",
      )}
    >
      <section
        aria-label="画板工作区"
        className={cn("flex min-h-0 min-w-0 flex-col", showCanvas ? "flex-1" : "shrink-0")}
        inert={doc.busy || (!doc.epoch && !doc.loadError)}
      >
        <header className="flex min-h-12 shrink-0 items-center gap-1 border-b border-border-subtle px-2 py-1">
          <CanvasFileBar
            current={doc.current}
            canvases={doc.canvases}
            onOpen={doc.openCanvas}
            onRename={() => setNameDialog(true)}
            onDelete={doc.deleteCanvas}
          />
          <Button
            variant="ghost"
            size="icon"
            onClick={() => doc.openCanvas()}
            aria-label="新建画板"
            title="新建画板"
          >
            <FilePlus2 />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="保存画板"
            title="保存画板（⌘/Ctrl + S）"
            disabled={!doc.epoch}
            className={cn(
              doc.status === "dirty" && "text-primary",
              doc.status === "error" && "text-destructive",
            )}
            onClick={save}
          >
            <Save />
          </Button>
          <div className="ms-auto flex shrink-0 items-center gap-2">
            {compact ? (
              <ChoiceGroup<"canvas" | "chat">
                label="架构视图切换"
                choices={[
                  ["canvas", "画布"],
                  ["chat", "助手"],
                ]}
                value={pane}
                onChange={setPane}
              />
            ) : (
              <>
                <span role="status" className="text-xs text-muted-foreground">
                  {doc.status === "error"
                    ? "保存失败"
                    : doc.status === "dirty"
                      ? "正在保存…"
                      : doc.current.id
                        ? "已保存"
                        : ""}
                </span>
                {!showChat && (
                  <Button
                    variant="ghost"
                    size="icon"
                    title="展开架构助手"
                    aria-label="展开架构助手"
                    onClick={() => chat.updatePrefs({ collapsed: false })}
                  >
                    <PanelRightOpen />
                  </Button>
                )}
              </>
            )}
          </div>
        </header>
        <div
          className={cn(
            "relative min-h-0 min-w-0 flex-1 overflow-hidden",
            // 画板原生工具条按整个视口计算宽度，嵌入分栏时按自身容器换行。
            "[&_[class*=keybinding]]:text-2xs! [&_.excalidraw--mobile_.App-top-bar>*]:w-full! [&_.excalidraw--mobile_.App-top-bar>*]:max-w-dialog-md! [&_.App-toolbar--mobile]:mx-auto! [&_.App-toolbar--mobile]:w-full!",
            "[&_.App-toolbar--mobile>.Stack]:flex! [&_.App-toolbar--mobile>.Stack]:flex-wrap! [&_.App-toolbar--mobile>.Stack]:justify-center!",
            "[&_.excalidraw--mobile_.App-toolbar-container]:relative [&_.excalidraw--mobile_.App-toolbar-container]:block! [&_.excalidraw--mobile_.App-toolbar-container]:w-full! [&_.mobile-misc-tools-container]:top-full! [&_.mobile-misc-tools-container]:right-0! [&_.mobile-misc-tools-container]:mt-2! [&_.mobile-misc-tools-container]:rounded-lg! [&_.mobile-misc-tools-container]:border! [&_.mobile-misc-tools-container]:border-border-subtle!",
            "pointer-coarse:[&_.excalidraw--mobile_button]:size-control-touch! pointer-coarse:[&_.excalidraw--mobile_.App-toolbar-container_label]:min-w-control-touch! pointer-coarse:[&_.excalidraw--mobile_.App-toolbar-container_label]:min-h-control-touch! [&_.excalidraw--mobile_.App-toolbar-container_label]:justify-center!",
            !showCanvas && "hidden",
          )}
        >
          {doc.loadError ? (
            <EmptyState
              title="无法读取画板"
              description={doc.loadError}
              action={<Button onClick={doc.retry}>重试</Button>}
            />
          ) : doc.epoch ? (
            <ErrorBoundary key={doc.epoch} label="架构画布">
              <ArchitectureCanvas apiRef={apiRef} getScene={doc.getScene} onChange={onChange} />
            </ErrorBoundary>
          ) : (
            <div
              className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Loader2 className="size-icon-md motion-safe:animate-spin" />
              正在加载画板…
            </div>
          )}
        </div>
        {nameDialog && (
          <CanvasNameDialog
            title={doc.current.id ? "重命名画板" : "保存画板"}
            initialName={doc.current.name}
            onCancel={() => setNameDialog(false)}
            onSubmit={(name) => {
              setNameDialog(false);
              void doc.saveNow(name);
            }}
          />
        )}
      </section>

      <aside
        aria-label="架构助手面板"
        className={cn(
          "relative flex min-h-0 flex-col overflow-hidden bg-background",
          compact ? "w-full flex-1" : "shrink-0 border-l border-border-subtle",
          !showChat && "hidden",
        )}
        style={compact ? undefined : { width }}
      >
        {!compact && (
          <div
            {...separator}
            className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none select-none hover:bg-primary/30 focus-visible:outline-2 focus-visible:outline-ring active:bg-primary/40"
          />
        )}
        <ArchitectureChatPanel
          chat={chat}
          canvasShapeCount={shapeCount}
          onCollapse={() => (compact ? setPane("canvas") : chat.updatePrefs({ collapsed: true }))}
        />
      </aside>
    </div>
  );
}
