import * as React from "react";
import type {
  ChatCategory,
  ChatSession,
  ImageSegment,
  OpenSettingsOptions,
  PythonCodeRunRecord,
  ModelCategory,
} from "../../types";
import { useUIStore } from "../../stores/ui-store";
import { useChatModelsQuery, useBindChatModel } from "../../hooks/use-chat-queries";
import { getPurposeBinding, type PurposeKind } from "../settings/providers/provider-registry";
import {
  entriesForCategory,
  entryLabel,
  findEnabledEntryForConfig,
} from "../settings/providers/model-library";
import { useChatShortcuts } from "../../hooks/use-chat-shortcuts";
import { ChatCategoryFilesLayout } from "../chat-files/ChatCategoryFilesLayout";
import { Sidebar } from "../layout/sidebar";
import { KernelMessageList } from "../kernel-chat/KernelMessageList";
import type { ChatEmptyStateContent } from "./chat-empty-content";
import { PromptInput, type ComposerMode } from "./prompt-input";
import { CommandPalette } from "./command-palette";

export interface ChatShellProps {
  sessionId: string | null;
  sessions: ChatSession[];
  categories?: ChatCategory[];
  sessionsLoading?: boolean;
  sessionsError?: string;
  onSessionsRetry?: () => void;
  searchActive?: boolean;
  onActiveSessionChange: (id: string) => void;
  onNewConversation: () => void;
  onNewSessionInCategory?: (categoryId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  searchValue: string;
  onSearchChange: (value: string) => void;
  onOpenSettings: (options?: OpenSettingsOptions) => void;
  onCreateCategory?: (
    name: string,
    config?: { systemPrompt?: string; allowedTools?: string[] },
  ) => void;
  onRenameCategory?: (categoryId: string, name: string) => void;
  onDeleteCategory?: (categoryId: string) => void;
  onMoveSessionToCategory?: (sessionId: string, categoryId: string) => void;

  input: string;
  onInputChange: (value: string) => void;
  composerMode: ComposerMode;
  onSend: () => void;
  onStop: () => void;
  isStopping?: boolean;
  attachments?: ImageSegment[];
  onAttachImages?: (files: File[]) => void;
  onAttachFiles?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
  composerDisabled?: boolean;
  autoApprove?: boolean;
  onToggleAutoApprove?: () => void;
  /** 可选：输入框上方待发送的运行时纠偏 / 上下文压缩操作条。 */
  composerTopBar?: React.ReactNode;
  statsBar?: React.ReactNode;

  pythonRunRecords?: Record<string, PythonCodeRunRecord>;
  onRunPython?: (target: {
    messageId: string;
    codeBlockIndex: number;
    code: string;
    codeHash: string;
  }) => void;
  embedded?: boolean;
  projectHeader?: React.ReactNode;
  conversationKind?: "chat" | "project";
  emptyState?: ChatEmptyStateContent;
  categoryPicker?: React.ReactNode;
  composerPlaceholder?: string;
  enabled?: boolean;
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * ChatShell — 基于 `tnbs-agent` 内核草稿块协议的聊天外壳：
 * 保留分类侧边栏、分类文件面板、命令面板与模型选择器。
 */
export function ChatShell({
  sessionId,
  sessions,
  categories = [],
  sessionsLoading,
  sessionsError,
  onSessionsRetry,
  searchActive = false,
  onActiveSessionChange,
  onNewConversation,
  onNewSessionInCategory,
  onDeleteSession,
  searchValue,
  onSearchChange,
  onOpenSettings,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onMoveSessionToCategory,
  input,
  onInputChange,
  composerMode,
  onSend,
  onStop,
  isStopping = false,
  attachments,
  onAttachImages,
  onAttachFiles,
  onRemoveAttachment,
  composerDisabled = false,
  autoApprove = false,
  onToggleAutoApprove,
  composerTopBar,
  statsBar,
  pythonRunRecords,
  onRunPython,
  embedded = false,
  projectHeader,
  conversationKind = "chat",
  emptyState,
  categoryPicker,
  composerPlaceholder,
  enabled = true,
  containerRef,
}: ChatShellProps) {
  const toggleSidebar = useUIStore((s) => s.toggleSidebar);
  const commandPaletteOpen = useUIStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useUIStore((s) => s.setCommandPaletteOpen);
  const toggleCommandPalette = useUIStore((s) => s.toggleCommandPalette);

  const modelsQuery = useChatModelsQuery();
  const bindChatModel = useBindChatModel();
  const settings = modelsQuery.data;
  const chatModelEntries = React.useMemo(
    () => entriesForCategory(settings?.modelLibrary ?? [], "text", { enabledOnly: true }),
    [settings],
  );
  const isPlainChat = conversationKind === "chat";
  const modelPurposeKind: PurposeKind = isPlainChat ? "chatChat" : "projectChat";
  const chatBinding = settings ? getPurposeBinding(settings, modelPurposeKind) : null;
  const activeChatEntry = findEnabledEntryForConfig(settings?.modelLibrary ?? [], chatBinding);
  const activeChatLabel =
    (activeChatEntry ? entryLabel(activeChatEntry) : "") ||
    chatBinding?.model ||
    chatBinding?.url ||
    undefined;

  const internalShellRef = React.useRef<HTMLDivElement>(null);
  const shellRef = containerRef ?? internalShellRef;
  const focusPrompt = React.useCallback(() => {
    const textarea = shellRef.current?.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="消息输入框"]',
    );
    textarea?.focus();
  }, [shellRef]);

  useChatShortcuts(
    {
      onToggleCommandPalette: toggleCommandPalette,
      onNewConversation,
      onToggleSidebar: toggleSidebar,
      onFocusPrompt: focusPrompt,
      onCloseArtifact: () => {},
      onToggleArtifactPanel: () => {},
    },
    { enabled },
  );

  const onOpenSettingsRef = React.useRef(onOpenSettings);
  React.useEffect(() => {
    onOpenSettingsRef.current = onOpenSettings;
  }, [onOpenSettings]);
  const handleConfigureModel = React.useCallback((category?: ModelCategory) => {
    onOpenSettingsRef.current({ providersCategory: category ?? "text" });
  }, []);

  return (
    <ChatCategoryFilesLayout
      chatFilesEnabled={isPlainChat && !embedded}
      containerRef={shellRef}
      chatHeader={projectHeader}
      artifactOverlay={embedded}
      sidebar={
        embedded ? undefined : (
          <Sidebar
            sessions={sessions}
            categories={categories}
            activeSessionId={sessionId}
            onActiveSessionChange={onActiveSessionChange}
            onNewSessionInCategory={onNewSessionInCategory}
            onDeleteSession={onDeleteSession}
            searchValue={searchValue}
            onSearchChange={onSearchChange}
            onOpenSettings={onOpenSettings}
            onCreateCategory={onCreateCategory}
            onRenameCategory={onRenameCategory}
            onDeleteCategory={onDeleteCategory}
            onMoveSessionToCategory={onMoveSessionToCategory}
            loading={sessionsLoading}
            error={sessionsError}
            onRetry={onSessionsRetry}
            searchActive={searchActive}
          />
        )
      }
      chatFooter={
        <div>
          {composerTopBar}
          <PromptInput
            value={input}
            onValueChange={onInputChange}
            mode={composerMode}
            onSend={onSend}
            onStop={onStop}
            stopping={isStopping}
            attachments={attachments}
            onAttachImages={onAttachImages}
            onAttachFiles={onAttachFiles}
            onRemoveAttachment={onRemoveAttachment}
            disabled={composerDisabled}
            placeholder={composerPlaceholder}
            models={chatModelEntries}
            activeEntryId={activeChatEntry?.id}
            activeLabel={activeChatLabel}
            modelMenuLabel={isPlainChat ? "聊天模型" : "项目模型"}
            onSelectModel={(entryId) => {
              const entry = chatModelEntries.find((item) => item.id === entryId);
              if (entry) bindChatModel.mutate({ kind: modelPurposeKind, entry });
            }}
            onConfigureModel={handleConfigureModel}
            autoApprove={autoApprove}
            onToggleAutoApprove={onToggleAutoApprove}
            statsBar={statsBar}
          />
        </div>
      }
    >
      {categoryPicker && !sessionId ? (
        categoryPicker
      ) : (
        <KernelMessageList
          threadId={sessionId}
          emptyState={emptyState}
          onPickPrompt={(prompt) => onInputChange(prompt)}
          pythonRunRecords={pythonRunRecords}
          onRunPython={onRunPython}
          modelLibraryId={activeChatEntry?.id}
        />
      )}
      {enabled && (
        <CommandPalette
          open={commandPaletteOpen}
          sessions={sessions}
          onOpenChange={setCommandPaletteOpen}
          onNewConversation={onNewConversation}
          onSelectSession={onActiveSessionChange}
          onFocusPrompt={focusPrompt}
          onToggleSidebar={toggleSidebar}
          onOpenSettings={onOpenSettings}
        />
      )}
    </ChatCategoryFilesLayout>
  );
}
