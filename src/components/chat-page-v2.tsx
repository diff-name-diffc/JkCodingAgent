import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { ContextUsage } from "./chat-page-v2/ContextUsage";
import type { ImageSegment, McpStatus } from "../types";
import {
  cancelKernelPendingInput,
  cancelKernelTurn,
  compactKernelThread,
  openKernelThread,
  steerKernelTurn,
  submitKernelTurn,
  useKernelThreadStore,
} from "../kernel/thread-store";
import { toast } from "./Toast";
import { ChatShell } from "./chat/chat-shell";
import { resolveChatEmptyState } from "./chat/chat-empty-content";
import { CategoryPickerState } from "./chat/category-picker-state";
import type { ComposerMode } from "./chat/prompt-input";
import { PlainChatHeader, ProjectChatHeader } from "./chat-page-v2/ChatPageHeaders";
import { usePythonRunController } from "./chat-page-v2/usePythonRunController";
import { useChatSessionController } from "./chat-page-v2/useChatSessionController";
import {
  appendUploadedFileReferences,
  formatUploadSizeLimit,
  MAX_UPLOAD_FILE_BYTES,
} from "./chat-page-v2/upload-files";
import { ChatPageOverlays } from "./chat-page-v2/ChatPageOverlays";
import { useCurrentGitBranch } from "../hooks/use-current-git-branch";
import { useProjectSessionTitle } from "../hooks/use-project-session-title";

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = typeof reader.result === "string" && reader.result.split(",")[1];
      if (data) resolve(data);
      else reject(new Error(`无法读取文件内容：${file.name}`));
    };
    reader.onerror = () => reject(reader.error ?? new Error(`文件读取失败：${file.name}`));
    reader.onabort = () => reject(new Error(`文件读取中止：${file.name}`));
    reader.readAsDataURL(file);
  });
}

export interface ChatPageV2Props {
  sessionId?: string | null;
  onSessionChange?: (sessionId: string | null) => void;
  conversationKind?: "project" | "chat";
  projectPath?: string;
  projectId?: string | null;
  projectName?: string | null;
  mcpStatus?: McpStatus | null;
  mcpChecking?: boolean;
  onOpenMcpStatus?: () => void;
  onClosePanel?: () => void;
  embedded?: boolean;
  workspaceVisible?: boolean;
}

export function ChatPageV2({
  sessionId,
  onSessionChange,
  conversationKind = "chat",
  projectPath = "",
  projectId = null,
  projectName = null,
  mcpStatus = null,
  mcpChecking = false,
  onOpenMcpStatus,
  onClosePanel,
  embedded = false,
  workspaceVisible = true,
}: ChatPageV2Props) {
  const [uncontrolledSessionId, setUncontrolledSessionId] = useState<string | null>(null);
  const activeSessionId = sessionId !== undefined ? sessionId : uncontrolledSessionId;
  const setActiveSessionId = useCallback(
    (nextSessionId: string | null) => {
      if (sessionId === undefined) setUncontrolledSessionId(nextSessionId);
      onSessionChange?.(nextSessionId);
    },
    [onSessionChange, sessionId],
  );

  const [input, setInput] = useState("");
  const [attachedImages, setAttachedImages] = useState<ImageSegment[]>([]);
  const [isStopping, setIsStopping] = useState(false);

  const isPlainChat = conversationKind === "chat";
  const clearDraft = useCallback(() => {
    setInput("");
    setAttachedImages([]);
  }, []);

  const chatSessions = useChatSessionController({
    activeSessionId,
    isPlainChat,
    embedded,
    setActiveSessionId,
    resetConversation: clearDraft,
    onSessionChange,
  });

  const activeCategory = isPlainChat ? chatSessions.activeCategory : null;
  const chatEmptyState = useMemo(() => {
    const base = resolveChatEmptyState(isPlainChat ? "plain" : "project");
    if (!isPlainChat || !activeCategory) return base;
    return {
      ...base,
      title: `「${activeCategory.name}」新对话`,
      copy: `本次会话使用「${activeCategory.name}」的系统提示词与工具配置。`,
    };
  }, [activeCategory, isPlainChat]);

  const needsCategoryChoice = isPlainChat && !embedded && !activeSessionId;

  const threadState = useKernelThreadStore((s) =>
    activeSessionId ? s.threads[activeSessionId] : undefined,
  );
  const isSessionRunning = Boolean(threadState?.running);
  const pendingSteers = useMemo(
    () => threadState?.pendingSteers ?? [],
    [threadState?.pendingSteers],
  );

  // 打开/重连线程：遵循内核 4 步协议，无条件挂载 WatchThread 回放活动回合。
  useEffect(() => {
    if (!activeSessionId) return;
    void openKernelThread(activeSessionId);
  }, [activeSessionId]);

  const currentSessionIdRef = useRef<string | null>(activeSessionId);
  currentSessionIdRef.current = activeSessionId;
  const shellContainerRef = useRef<HTMLDivElement>(null);
  const pythonRuns = usePythonRunController(activeSessionId, currentSessionIdRef);

  const projectSessionTitle = useProjectSessionTitle(
    isPlainChat ? null : projectId,
    isPlainChat ? null : activeSessionId,
  );
  const currentBranch = useCurrentGitBranch(
    !isPlainChat && projectPath ? projectPath : null,
    !isPlainChat && workspaceVisible,
  );

  const previousSessionIdRef = useRef(activeSessionId);
  useEffect(() => {
    if (previousSessionIdRef.current === activeSessionId) return;
    previousSessionIdRef.current = activeSessionId;
    clearDraft();
    setIsStopping(false);
  }, [activeSessionId, clearDraft]);

  const isRunning = isSessionRunning || isStopping;
  const composerMode: ComposerMode = isRunning ? "stop" : "send";

  const handleSend = useCallback(() => {
    const text = input.trim();
    if (!text && attachedImages.length === 0) return;
    if (!activeSessionId) {
      toast.warning("请先选择分类开始新对话：点击上方分类卡片，或用左侧分类行的 ＋。");
      return;
    }
    const imageIds = attachedImages.map((img) => img.imageId);
    const displayImages = attachedImages.map((img) => `chat-image://${img.imageId}`);
    clearDraft();
    void submitKernelTurn({
      threadId: activeSessionId,
      text,
      imageIds,
      displayImages,
    });
  }, [activeSessionId, attachedImages, clearDraft, input]);

  const handleSteer = useCallback(async () => {
    const text = input.trim();
    if (!activeSessionId || !text) return;
    setInput("");
    try {
      await steerKernelTurn(activeSessionId, text);
    } catch (err) {
      if (currentSessionIdRef.current === activeSessionId) setInput((draft) => draft || text);
      toast.error(`纠偏发送失败：${String(err)}`);
    }
  }, [activeSessionId, input]);

  const handleStop = useCallback(async () => {
    if (!activeSessionId || isStopping) return;
    setIsStopping(true);
    try {
      if (!(await cancelKernelTurn(activeSessionId)))
        toast.warning("没有可停止的回合，生成可能已结束。");
    } catch (err) {
      toast.error(`停止生成失败：${String(err)}`);
    } finally {
      if (currentSessionIdRef.current === activeSessionId) setIsStopping(false);
    }
  }, [activeSessionId, isStopping]);

  const handleCompact = useCallback(async () => {
    if (!activeSessionId || isRunning) return;
    try {
      await compactKernelThread(activeSessionId);
    } catch (err) {
      toast.error(`压缩上下文失败：${String(err)}`);
    }
  }, [activeSessionId, isRunning]);

  const handleAttachImages = useCallback(
    (files: File[]) => {
      void (async () => {
        if (!activeSessionId) {
          toast.warning("请先选择分类开始新对话，再添加图片。");
          return;
        }
        for (const file of files) {
          if (currentSessionIdRef.current !== activeSessionId) return;
          try {
            const base64 = await readFileAsBase64(file);
            if (currentSessionIdRef.current !== activeSessionId) return;
            const saved = await invoke<{ imageId: string; mimeType: string }>("save_chat_image", {
              workspaceId: activeSessionId,
              imageDataBase64: base64,
              mimeType: file.type || "image/png",
            });
            if (currentSessionIdRef.current !== activeSessionId) return;
            setAttachedImages((prev) => [
              ...prev,
              {
                id: crypto.randomUUID(),
                type: "image",
                imageId: saved.imageId,
                source: "user_paste",
                mimeType: saved.mimeType,
              },
            ]);
          } catch (err) {
            toast.error(`图片保存失败：${String(err)}`);
          }
        }
      })();
    },
    [activeSessionId],
  );

  const handleRemoveAttachment = useCallback((id: string) => {
    setAttachedImages((prev) => prev.filter((image) => image.id !== id));
  }, []);

  const handleAttachFiles = useCallback(
    (files: File[]) => {
      void (async () => {
        if (!activeSessionId) {
          toast.warning("请先选择分类开始新对话，再上传文件。");
          return;
        }
        const uploaded: string[] = [];
        for (const file of files) {
          if (currentSessionIdRef.current !== activeSessionId) return;
          if (file.size > MAX_UPLOAD_FILE_BYTES) {
            toast.error(`文件超过大小上限（${formatUploadSizeLimit()}），未上传：${file.name}`);
            continue;
          }
          try {
            const base64 = await readFileAsBase64(file);
            if (currentSessionIdRef.current !== activeSessionId) return;
            const saved = await invoke<{ path: string }>("chat_upload_file", {
              workspaceId: activeSessionId,
              fileName: file.name,
              dataBase64: base64,
            });
            uploaded.push(saved.path);
          } catch (err) {
            toast.error(`文件上传失败（${file.name}）：${String(err)}`);
          }
        }
        if (uploaded.length > 0 && currentSessionIdRef.current === activeSessionId) {
          setInput((prev) => appendUploadedFileReferences(prev, uploaded));
        }
      })();
    },
    [activeSessionId],
  );

  const composerTopBar = useMemo(() => {
    if (!activeSessionId || pendingSteers.length === 0) return undefined;
    return (
      <div className="mx-auto mb-1.5 flex w-full max-w-chat-column flex-wrap items-center gap-1.5">
        {pendingSteers.map((steer, idx) => {
          const reqId = steer.origin?.requestId;
          return (
            <span
              key={reqId ?? idx}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-primary-border bg-primary-subtle px-2 py-1 text-2xs text-primary"
            >
              <span className="truncate">待注入纠偏：{steer.text}</span>
              {reqId && (
                <button
                  type="button"
                  aria-label="撤回该条纠偏"
                  className="flex size-5 shrink-0 items-center justify-center rounded-xs text-primary hover:bg-primary-soft"
                  onClick={() =>
                    void cancelKernelPendingInput(activeSessionId, reqId).catch((err) =>
                      toast.error(`撤回纠偏失败：${String(err)}`),
                    )
                  }
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              )}
            </span>
          );
        })}
      </div>
    );
  }, [activeSessionId, pendingSteers]);

  const chatHeader = !isPlainChat ? (
    <ProjectChatHeader
      sessionTitle={projectSessionTitle}
      projectName={projectName}
      branchName={currentBranch}
      isLoading={isSessionRunning}
      isStopping={isStopping}
      mcpStatus={mcpStatus}
      mcpChecking={mcpChecking}
      onOpenMcpStatus={onOpenMcpStatus}
      onClosePanel={onClosePanel}
    />
  ) : embedded ? undefined : (
    <PlainChatHeader
      title={needsCategoryChoice ? "新对话" : chatSessions.activeTitle}
      category={chatSessions.activeCategory}
      isLoading={isSessionRunning}
      isStopping={isStopping}
      mcpStatus={mcpStatus}
      mcpChecking={mcpChecking}
      onOpenMcpStatus={onOpenMcpStatus}
    />
  );

  return (
    <div className="flex h-full w-full min-w-0 overflow-hidden">
      <div className="min-w-0 flex-1">
        <ChatShell
          sessionId={activeSessionId}
          enabled={workspaceVisible}
          containerRef={shellContainerRef}
          sessions={chatSessions.sessions}
          categories={chatSessions.categories}
          sessionsLoading={chatSessions.sessionsLoading}
          sessionsError={chatSessions.sessionsError}
          onSessionsRetry={chatSessions.retrySessions}
          searchActive={chatSessions.searchActive}
          onActiveSessionChange={chatSessions.selectSession}
          onNewConversation={chatSessions.newConversation}
          onNewSessionInCategory={
            isPlainChat && !embedded ? chatSessions.newSessionInCategory : undefined
          }
          onDeleteSession={isPlainChat && !embedded ? chatSessions.deleteChatSession : undefined}
          searchValue={chatSessions.search}
          onSearchChange={chatSessions.setSearch}
          onCreateCategory={isPlainChat && !embedded ? chatSessions.createChatCategory : undefined}
          onRenameCategory={isPlainChat && !embedded ? chatSessions.renameChatCategory : undefined}
          onDeleteCategory={isPlainChat && !embedded ? chatSessions.deleteChatCategory : undefined}
          onMoveSessionToCategory={isPlainChat && !embedded ? chatSessions.moveSession : undefined}
          input={input}
          onInputChange={setInput}
          composerMode={composerMode}
          onSend={handleSend}
          onStop={handleStop}
          onSteer={() => void handleSteer()}
          composerDisabled={needsCategoryChoice && !activeSessionId}
          isStopping={isStopping}
          attachments={attachedImages}
          onAttachImages={handleAttachImages}
          onAttachFiles={isPlainChat ? handleAttachFiles : undefined}
          onRemoveAttachment={handleRemoveAttachment}
          composerTopBar={composerTopBar}
          statsBar={
            activeSessionId && (
              <ContextUsage
                key={activeSessionId}
                threadId={activeSessionId}
                running={isRunning}
                onCompact={handleCompact}
              />
            )
          }
          pythonRunRecords={pythonRuns.records}
          onRunPython={pythonRuns.run}
          embedded={embedded}
          projectHeader={chatHeader}
          conversationKind={conversationKind}
          emptyState={chatEmptyState}
          categoryPicker={
            isPlainChat && !embedded ? (
              <CategoryPickerState
                categories={chatSessions.categories}
                loading={chatSessions.categoriesLoading}
                onPickCategory={chatSessions.newSessionInCategory}
                onCreateCategory={chatSessions.createChatCategory}
              />
            ) : undefined
          }
          composerPlaceholder={needsCategoryChoice ? "先选择上方分类或左侧会话…" : undefined}
        />
      </div>
      <ChatPageOverlays
        pythonDrawerOpen={pythonRuns.drawerOpen}
        pythonTarget={pythonRuns.target}
        pythonRecord={pythonRuns.selectedRecord}
        pythonRunning={pythonRuns.selectedRunning}
        onClosePython={() => pythonRuns.setDrawerOpen(false)}
        onRunPython={pythonRuns.run}
        onStopPython={pythonRuns.stop}
        onClearPython={pythonRuns.clear}
      />
    </div>
  );
}
