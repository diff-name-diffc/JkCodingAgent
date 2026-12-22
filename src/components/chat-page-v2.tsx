import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Gauge, Minimize2, SendHorizonal, X } from "lucide-react";
import type { ImageSegment, McpStatus, OpenSettingsOptions } from "../types";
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
  onOpenSettings: (options?: OpenSettingsOptions) => void;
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
  onOpenSettings,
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
    if (!activeSessionId) {
      toast.warning("请先选择或创建会话，再开启免审。");
      return;
    }
    setAutoApprove(activeSessionId, !autoApprove);
  }, [activeSessionId, autoApprove, setAutoApprove]);
  const isSessionRunning = Boolean(threadState?.running);
  const hasBlocks = (threadState?.blocks.length ?? 0) > 0;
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
      <div className="ai-composer-stats">
        <span
          className="ai-composer-stat"
          title={`当前上下文 ${used.toLocaleString()} tokens${cap > 0 ? ` / ${cap.toLocaleString()}` : ""}`}
        >
          <Gauge size={11} strokeWidth={2} aria-hidden="true" />
          上下文 {formatTokenAxis(used)}
          {cap > 0 ? ` / ${formatTokenAxis(cap)} (${pct}%)` : ""}
        </span>
        {!isRunning && (
          <button
            type="button"
            className="ai-composer-stat cursor-pointer hover:text-foreground"
            onClick={() => void handleCompact()}
            title="调用内核 CompactThread 压缩上下文"
          >
            <Minimize2 size={11} strokeWidth={2} aria-hidden="true" />
            压缩
          </button>
        )}
      </div>
    );
  }, [activeSessionId, contextReport, handleCompact, isRunning]);

  const composerTopBar = useMemo(() => {
    if (!activeSessionId || (!pendingSteers.length && !(isSessionRunning && input.trim()))) {
      return undefined;
    }
    return (
      <div className="ai-chat-column flex flex-wrap items-center gap-1.5 pb-1.5">
        {pendingSteers.map((steer, idx) => {
          const reqId = steer.origin?.requestId;
          return (
            <span
              key={reqId ?? idx}
              className="inline-flex max-w-xs items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[11px] text-primary"
            >
              <span className="truncate">纠偏：{steer.text}</span>
              {reqId && (
                <button
                  type="button"
                  aria-label="撤回纠偏"
                  className="hover:opacity-70"
                  onClick={() => void cancelKernelPendingInput(activeSessionId, reqId)}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          );
        })}
        {isSessionRunning && input.trim() && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="ml-auto h-6 gap-1 px-2 text-[11px]"
            onClick={() => void handleSteer()}
          >
            <SendHorizonal className="h-3 w-3" aria-hidden />
            纠偏当前轮
          </Button>
        )}
      </div>
    );
  }, [activeSessionId, handleSteer, input, isSessionRunning, pendingSteers]);

  const chatHeader = !isPlainChat ? (
    <ProjectChatHeader
      sessionTitle={projectSessionTitle}
      projectName={projectName}
      branchName={currentBranch}
      isLoading={isSessionRunning}
      isStopping={isStopping}
      hasMessages={hasBlocks}
      mcpStatus={mcpStatus}
      mcpChecking={mcpChecking}
      onOpenMcpStatus={onOpenMcpStatus}
      onClearMessages={() => toast.warning("内核线程历史不可清空，可新建会话或删除当前会话。")}
      onOpenSettings={onOpenSettings}
      onClosePanel={onClosePanel}
    />
  ) : embedded ? undefined : (
    <PlainChatHeader
      title={needsCategoryChoice ? "开始新对话" : chatSessions.activeTitle}
      category={chatSessions.activeCategory}
      isLoading={isSessionRunning}
      isStopping={isStopping}
      hasMessages={hasBlocks}
      mcpStatus={mcpStatus}
      mcpChecking={mcpChecking}
      onOpenMcpStatus={onOpenMcpStatus}
      onClearMessages={() => toast.warning("内核线程历史不可清空，可新建会话或删除当前会话。")}
      onOpenSettings={onOpenSettings}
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
          onOpenSettings={onOpenSettings}
          onCreateCategory={isPlainChat && !embedded ? chatSessions.createChatCategory : undefined}
          onRenameCategory={isPlainChat && !embedded ? chatSessions.renameChatCategory : undefined}
          onDeleteCategory={isPlainChat && !embedded ? chatSessions.deleteChatCategory : undefined}
          onMoveSessionToCategory={isPlainChat && !embedded ? chatSessions.moveSession : undefined}
          input={input}
          onInputChange={setInput}
          composerMode={composerMode}
          onSend={handleSend}
          onStop={handleStop}
          isStopping={isStopping}
          attachments={attachedImages}
          onAttachImages={handleAttachImages}
          onAttachFiles={isPlainChat ? handleAttachFiles : undefined}
          onRemoveAttachment={handleRemoveAttachment}
          autoApprove={autoApprove}
          onToggleAutoApprove={handleToggleAutoApprove}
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
          composerPlaceholder={needsCategoryChoice ? "先选择分类，开始新对话…" : undefined}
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
