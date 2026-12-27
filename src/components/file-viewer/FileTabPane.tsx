import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertCircle, Loader2 } from "lucide-react";
import { Button } from "../ui/button";
import { LargeFileViewer } from "./LargeFileViewer";
import type { FileMeta } from "./large-file-types";
import { ImageFilePane } from "./ImageFilePane";
import { FilePaneHeader } from "./FilePaneHeader";
import { MarkdownRenderer } from "../markdown/MarkdownRenderer";
import { resolveFilePresentation } from "../../file-icons";
import type { EditorTab } from "../../hooks/useProjectPanels";

type OpenFileTab = Extract<EditorTab, { kind: "file" }>;

type SaveStatus = "idle" | "saving" | "saved" | "error";

const LARGE_FILE_THRESHOLD = 2 * 1024 * 1024;

const MonacoEditorPane = lazy(() =>
  import("./MonacoEditorPane").then((module) => ({ default: module.MonacoEditorPane })),
);

function FileLoading() {
  return (
    <div
      className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground"
      role="status"
    >
      <Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" />
      正在加载文件…
    </div>
  );
}

export function FileTabPane({
  active,
  tab,
  projectPath,
  onDirtyChange,
}: {
  active: boolean;
  tab: OpenFileTab;
  projectPath: string;
  /** 未保存状态上报：标签条据此渲染脏标记圆点。 */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [previewMode, setPreviewMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [content, setContent] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [fileMeta, setFileMeta] = useState<FileMeta | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedContentRef = useRef("");
  const contentRef = useRef<string | null>(null);
  const queuedSaveContentRef = useRef<string | null>(null);
  const saveInFlightRef = useRef(false);

  const presentation = useMemo(
    () => resolveFilePresentation({ name: tab.name, path: tab.path }),
    [tab.name, tab.path],
  );
  const isImage = presentation.isPreviewableImage;
  const isMarkdown = presentation.isMarkdown;
  // 多根场景（普通聊天「分类文件」面板）tab 自带授权根；缺省回退外层 projectPath。
  const effectiveRoot = tab.root ?? projectPath;

  const isLargeFile = fileMeta !== null && fileMeta.sizeBytes >= LARGE_FILE_THRESHOLD;
  /** 脏定义：防抖保存中/保存失败；saved 短暂回显不算。大文件为只读查看，恒不脏。 */
  const dirty = saveStatus === "saving" || saveStatus === "error";

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    setPreviewMode(false);
  }, [tab.path]);

  useEffect(
    () => () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
      if (savedResetRef.current) {
        clearTimeout(savedResetRef.current);
      }
    },
    [],
  );

  const flushQueuedSave = useCallback(async () => {
    if (saveInFlightRef.current) {
      return;
    }

    saveInFlightRef.current = true;
    try {
      while (queuedSaveContentRef.current !== null) {
        const contentToSave = queuedSaveContentRef.current;
        queuedSaveContentRef.current = null;

        await invoke("write_file_content", {
          path: tab.path,
          content: contentToSave,
          projectPath: effectiveRoot,
        });

        savedContentRef.current = contentToSave;
      }

      setSaveStatus("saved");
      if (savedResetRef.current) {
        clearTimeout(savedResetRef.current);
      }
      savedResetRef.current = setTimeout(() => setSaveStatus("idle"), 1800);
    } catch {
      setSaveStatus("error");
    } finally {
      saveInFlightRef.current = false;
      if (queuedSaveContentRef.current !== null) {
        void flushQueuedSave();
      }
    }
  }, [effectiveRoot, tab.path]);

  useEffect(() => {
    if (isImage) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setSaveStatus("idle");
    setContent(null);
    contentRef.current = null;
    setFileMeta(null);
    queuedSaveContentRef.current = null;
    saveInFlightRef.current = false;

    invoke<FileMeta>("get_file_meta", { path: tab.path, projectPath: effectiveRoot })
      .then((meta) => {
        if (cancelled) {
          return;
        }

        if (meta.sizeBytes >= LARGE_FILE_THRESHOLD) {
          setFileMeta(meta);
          setLoading(false);
          return;
        }

        invoke<string>("read_file_content", { path: tab.path, projectPath: effectiveRoot })
          .then((nextContent) => {
            if (cancelled) {
              return;
            }

            savedContentRef.current = nextContent;
            contentRef.current = nextContent;
            setContent(nextContent);
            setFileMeta(meta);
            setLoading(false);
          })
          .catch((err) => {
            if (!cancelled) {
              setError(String(err));
              setLoading(false);
            }
          });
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
  }, [isImage, effectiveRoot, tab.path, reloadNonce]);

  const handleChange = useCallback(
    (value: string) => {
      contentRef.current = value;
      setContent(value);

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
      if (savedResetRef.current) {
        clearTimeout(savedResetRef.current);
      }

      if (savedContentRef.current === value) {
        setSaveStatus("idle");
        return;
      }

      setSaveStatus("saving");
      saveTimerRef.current = setTimeout(async () => {
        try {
          queuedSaveContentRef.current = value;
          await flushQueuedSave();
        } catch {
          setSaveStatus("error");
        }
      }, 900);
    },
    [flushQueuedSave],
  );

  if (isImage) {
    return <ImageFilePane filePath={tab.path} fileName={tab.name} projectPath={effectiveRoot} />;
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-background">
      <FilePaneHeader
        projectPath={effectiveRoot}
        filePath={tab.path}
        saveStatus={saveStatus}
        isMarkdown={isMarkdown}
        previewMode={previewMode}
        onTogglePreview={isMarkdown ? () => setPreviewMode((prev) => !prev) : undefined}
      />

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {loading && <FileLoading />}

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

        {!loading && !error && isLargeFile && (
          <LargeFileViewer
            active={active}
            sessionId={tab.id}
            filePath={tab.path}
            projectPath={effectiveRoot}
            meta={fileMeta}
          />
        )}

        {!loading &&
          !error &&
          content !== null &&
          !isLargeFile &&
          (isMarkdown && previewMode ? (
            <div className="chat-scroll min-h-0 flex-1 overflow-y-auto bg-muted/35 px-4 py-6">
              <div className="mx-auto max-w-4xl rounded-xl border border-border-subtle bg-card p-5 shadow-xs sm:p-8">
                <MarkdownRenderer content={content} variant="document" />
              </div>
            </div>
          ) : (
            <Suspense fallback={<FileLoading />}>
              <MonacoEditorPane
                active={active}
                initialValue={content}
                filePath={tab.path}
                language={presentation.monacoLanguage}
                onChange={handleChange}
              />
            </Suspense>
          ))}
      </div>
    </div>
  );
}
