import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useQuery } from "@tanstack/react-query";
import { Files, FolderOpen, X } from "lucide-react";
import { useUIStore } from "../stores/ui-store";
import { useEditorTabs } from "../hooks/use-editor-tabs";
import { cn } from "../lib/cn";
import { shortenPath } from "../utils/filePaths";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { ConfirmDialog } from "./settings/ConfirmDialog";
import { FileExplorer } from "./FileExplorer";
import { FileViewer } from "./FileViewer";

export default function SessionFilesDialog({
  sessionId,
  title,
}: {
  sessionId: string;
  title?: string;
}) {
  const showFiles = useUIStore((s) => s.showSessionFiles);
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(true);
  const { fileTree, fileViewer, hasEditorContent } = useEditorTabs(() => setPreviewOpen(true));
  const directory = useQuery({
    queryKey: ["chat", "session-directory", sessionId],
    staleTime: 0,
    retry: false,
    queryFn: () => invoke<string | null>("chat_session_directory", { sessionId }),
  });
  const root = directory.data;
  const preview = previewOpen && hasEditorContent;
  function close() {
    if (dirty) setConfirming(true);
    else showFiles(null);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        size="preview"
        className="h-lightbox"
        aria-describedby={undefined}
        dismissible={false}
      >
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b border-border-subtle bg-sidebar backdrop-blur-glass px-4 py-1.5 pointer-coarse:min-h-14">
          <FolderOpen aria-hidden className="size-icon-lg shrink-0 text-primary" />
          <DialogTitle className="shrink-0">会话文件</DialogTitle>
          <span
            className="me-auto min-w-0 truncate text-xs text-muted-foreground"
            title={root ?? title}
          >
            {title || (root && shortenPath(root))}
          </span>
          {!preview && hasEditorContent && (
            <Button variant="outline" size="sm" onClick={() => setPreviewOpen(true)}>
              返回预览
            </Button>
          )}
          <Button aria-label="关闭会话文件" variant="ghost" size="icon" onClick={close}>
            <X aria-hidden />
          </Button>
        </header>
        {root ? (
          <div className="flex min-h-0 flex-1">
            <aside
              aria-label="会话文件树"
              className={cn(
                "min-h-0 w-full shrink-0 border-r border-border-subtle md:w-64",
                preview && "max-md:hidden",
              )}
            >
              <FileExplorer key={root} projectPath={root} {...fileTree} />
            </aside>
            <section
              aria-label="会话文件预览与编辑"
              className={cn("flex min-h-0 min-w-0 flex-1", !preview && "max-md:hidden")}
            >
              {hasEditorContent && (
                <div className={cn("min-w-0 flex-1", !preview && "hidden")}>
                  <FileViewer
                    projectPath={root}
                    {...fileViewer}
                    onDirtyChange={setDirty}
                    onHide={() => setPreviewOpen(false)}
                    hideLabel="返回会话文件树"
                  />
                </div>
              )}
              {!preview && (
                <EmptyState
                  className="flex-1"
                  icon={<Files />}
                  title="选择文件以预览或编辑"
                  description={shortenPath(root)}
                />
              )}
            </section>
          </div>
        ) : directory.isLoading ? (
          <p className="p-4 text-sm text-muted-foreground" role="status">
            正在读取目录…
          </p>
        ) : (
          <EmptyState
            className="flex-1"
            icon={<FolderOpen />}
            title={directory.error ? "无法读取会话目录" : "会话目录尚未创建"}
            description={
              directory.error ? String(directory.error) : "上传文件或运行工具后可在这里查看结果。"
            }
            action={
              <Button size="sm" variant="outline" onClick={() => void directory.refetch()}>
                刷新
              </Button>
            }
          />
        )}
        <ConfirmDialog
          open={confirming}
          title="关闭会话文件？"
          description="部分修改尚未写入磁盘，关闭后可能丢失。"
          confirmLabel="仍然关闭"
          cancelLabel="返回编辑"
          onConfirm={() => showFiles(null)}
          onCancel={() => setConfirming(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
