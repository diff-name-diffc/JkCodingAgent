import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Gauge, Minimize2, X } from "lucide-react";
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
import { Button } from "./ui/button";

function readFileAsBase64(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      resolve(typeof result === "string" ? (result.split(",")[1] ?? null) : null);
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

function formatTokenAxis(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(Math.round(tokens));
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
      copy: `本场对话运行在「${activeCategory.name}」分类下——已启用该分类的系统提示词、共享目录与工具集。`,
    };
  }, [activeCategory, isPlainChat]);

  const needsCategoryChoice = isPlainChat && !embedded && !activeSessionId;

  const threadState = useKernelThreadStore((s) =>
    activeSessionId ? s.threads[activeSessionId] : undefined,
  );
  const contextReport = useKernelThreadStore((s) =>
    activeSessionId ? s.contextReports[activeSessionId] : undefined,
  );
  const autoApprove = useKernelThreadStore((s) =>
    activeSessionId ? Boolean(s.autoApproveThreads[activeSessionId]) : false,
  );
  const setAutoApprove = useKernelThreadStore((s) => s.setAutoApprove);
  const handleToggleAutoApprove = useCallback(() => {
    if (activeSessionId) setAutoApprove(activeSessionId, !autoApprove);
  }, [activeSessionId, autoApprove, setAutoApprove]);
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
      setInput(text);
      toast.error(`纠偏发送失败：${String(err)}`);
    }
  }, [activeSessionId, input]);

  const handleStop = useCallback(async () => {
    if (!activeSessionId || isStopping) return;
    setIsStopping(true);
    try {
      await cancelKernelTurn(activeSessionId);
    } catch (err) {
      console.error("停止生成失败:", err);
    } finally {
      setIsStopping(false);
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
          const base64 = await readFileAsBase64(file);
          if (!base64) continue;
          try {
            const saved = await invoke<{ imageId: string; mimeType: string }>("save_chat_image", {
              workspaceId: activeSessionId,
              imageDataBase64: base64,
              mimeType: file.type || "image/png",
            });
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
          if (file.size > MAX_UPLOAD_FILE_BYTES) {
            toast.error(`文件超过大小上限（${formatUploadSizeLimit()}），未上传：${file.name}`);
            continue;
          }
          const base64 = await readFileAsBase64(file);
          if (!base64) continue;
          try {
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
        if (uploaded.length > 0) {
          setInput((prev) => appendUploadedFileReferences(prev, uploaded));
        }
      })();
    },
    [activeSessionId],
  );

  const statsBar = useMemo(() => {
    if (!activeSessionId || !contextReport || contextReport.activeContextTokens <= 0) {
      return undefined;
    }
    const used = contextReport.activeContextTokens;
    const cap = contextReport.contextWindowTokens ?? 0;
    const pct = cap > 0 ? Math.min(100, Math.max(1, Math.round((used / cap) * 100))) : null;
    return (
      <div className="flex min-w-0 items-center gap-2">
        <span
          className="inline-flex min-w-0 items-center gap-1.5 truncate tabular-nums text-muted-foreground"
          title={`当前上下文 ${used.toLocaleString()} tokens${cap > 0 ? ` / ${cap.toLocaleString()}` : ""}`}
        >
          <Gauge className="size-3 shrink-0" aria-hidden="true" />
          <span>
            上下文 {formatTokenAxis(used)}
            {cap > 0 ? ` / ${formatTokenAxis(cap)} (${pct}%)` : ""}
          </span>
        </span>
        {pct !== null && (
          <span
            className="hidden h-1 w-12 shrink-0 overflow-hidden rounded-full bg-muted @sm:block"
            role="progressbar"
            aria-label="上下文占用比例"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <span
              className={`block h-full rounded-full ${pct >= 85 ? "bg-destructive" : pct >= 70 ? "bg-warning" : "bg-primary"}`}
              style={{ width: `${pct}%` }}
            />
          </span>
        )}
        {!isRunning && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 shrink-0 px-1.5 text-[11px] font-normal text-muted-foreground"
            onClick={() => void handleCompact()}
            title="调用内核 CompactThread 压缩上下文"
          >
            <Minimize2 className="size-3" aria-hidden="true" />
            压缩
          </Button>
        )}
      </div>
    );
  }, [activeSessionId, contextReport, handleCompact, isRunning]);

  const composerTopBar = useMemo(() => {
    if (!activeSessionId || pendingSteers.length === 0) return undefined;
    return (
      <div className="mx-auto mb-1.5 flex w-full max-w-[880px] flex-wrap items-center gap-1.5">
        {pendingSteers.map((steer, idx) => {
          const reqId = steer.origin?.requestId;
          return (
            <span
              key={reqId ?? idx}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-primary-border bg-primary-subtle px-2 py-1 text-[11px] text-primary"
            >
              <span className="truncate">待注入纠偏：{steer.text}</span>
              {reqId && (
                <button
                  type="button"
                  aria-label="撤回该条纠偏"
                  className="flex size-5 shrink-0 items-center justify-center rounded text-primary hover:bg-primary-soft"
                  onClick={() => void cancelKernelPendingInput(activeSessionId, reqId)}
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
          autoApprove={autoApprove}
          onToggleAutoApprove={activeSessionId ? handleToggleAutoApprove : undefined}
          composerTopBar={composerTopBar}
          statsBar={statsBar}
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
