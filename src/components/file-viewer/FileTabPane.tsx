import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Loader2 } from "lucide-react";
import { createAutoSaveQueue } from "../../lib/auto-save-queue";
import { resolveFilePresentation } from "../../file-icons";
import { MarkdownRenderer } from "../markdown/MarkdownRenderer";
import type { EditorTab } from "../project/main-tabs";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/empty-state";
import { FilePaneHeader, type FileSaveStatus } from "./FilePaneHeader";
import { ImageFilePane } from "./ImageFilePane";
import { LargeFileViewer } from "./LargeFileViewer";

const MonacoEditorPane = lazy(() =>
  import("./MonacoEditorPane").then((m) => ({ default: m.MonacoEditorPane })),
);

interface Props {
  active: boolean;
  tab: Extract<EditorTab, { kind: "file" }>;
  projectPath: string;
  onDirtyChange: (dirty: boolean) => void;
}

function FileLoading() {
  return (
    <div
      className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
      role="status"
    >
      <Loader2 className="size-icon-md text-primary motion-safe:animate-spin" aria-hidden />
      正在加载文件…
    </div>
  );
}

export function FileTabPane(props: Props) {
  const { tab, projectPath, active } = props;
  const { name, path } = tab;
  const presentation = resolveFilePresentation(tab);
  const file = useQuery({
    queryKey: ["file", projectPath, path],
    enabled: !presentation.isPreviewableImage,
    // 只保留已打开标签的初始内容。窗口重新聚焦不能覆盖编辑中的文本。
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: () => invoke<string | null>("read_file_content", { path, projectPath }),
  });
  if (presentation.isPreviewableImage)
    return <ImageFilePane filePath={path} fileName={name} projectPath={projectPath} />;
  if (file.isError)
    return (
      <EmptyState
        className="h-full"
        title="无法读取文件"
        description={String(file.error)}
        action={
          <Button variant="outline" size="sm" onClick={() => void file.refetch()}>
            重试加载
          </Button>
        }
      />
    );
  if (file.isPending) return <FileLoading />;
  if (file.data === null)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <FilePaneHeader filePath={path} projectPath={projectPath} />
        <LargeFileViewer active={active} filePath={path} projectPath={projectPath} />
      </div>
    );
  return <TextEditor {...props} initial={file.data} />;
}

function TextEditor({
  tab,
  projectPath,
  active,
  onDirtyChange,
  initial,
}: Props & { initial: string }) {
  const [preview, setPreview] = useState(false);
  const [status, setStatus] = useState<FileSaveStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const text = useRef(initial);
  const { path } = tab;
  const { isMarkdown, monacoLanguage } = resolveFilePresentation(tab);

  const queue = useMemo(
    () =>
      createAutoSaveQueue<string>({
        read: () => text.current,
        save: async (content) => {
          await invoke<void>("write_file_content", { path, projectPath, content });
          return content;
        },
        onSaved: () => setStatus("saved"),
        onStatus: ({ dirty, error }) => {
          setError(error?.message ?? null);
          if (dirty) setStatus(error ? "error" : "saving");
        },
      }),
    [path, projectPath],
  );

  useEffect(() => {
    onDirtyChange(status === "saving" || status === "error");
  }, [status, onDirtyChange]);
  useEffect(() => () => queue.discardPending(), [queue]);
  const change = useCallback(
    (next: string) => {
      if (text.current === next) return;
      text.current = next;
      queue.scheduleSave();
    },
    [queue],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <FilePaneHeader
        projectPath={projectPath}
        filePath={path}
        saveStatus={status}
        previewMode={preview}
        onTogglePreview={isMarkdown ? () => setPreview((value) => !value) : undefined}
      />
      {error && (
        <div
          className="flex flex-wrap items-center gap-2 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          <p className="min-w-0 grow basis-32 break-words">{error}</p>
          <Button size="sm" variant="outline" onClick={() => void queue.flush()}>
            重试保存
          </Button>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {preview ? (
          <div className="chat-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <MarkdownRenderer
              content={text.current}
              variant="document"
              className="mx-auto max-w-chat-column"
            />
          </div>
        ) : (
          <Suspense fallback={<FileLoading />}>
            <MonacoEditorPane
              active={active}
              initialValue={text.current}
              filePath={path}
              language={monacoLanguage}
              onChange={change}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
