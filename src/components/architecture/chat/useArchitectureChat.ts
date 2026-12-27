/**
 * 架构助手聊天面板的数据钩子（接入 `tnbs-agent` 内核）：
 * 会话懒创建（`kernel_create_thread(kind: "architecture")`）、双重感知（截图 + 快照）、
 * 流式草稿块发送与取消（每轮附带可选画布快照与截图）。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { exportToBlob } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { KernelThreadSummary } from "../../../types";
import { ARCH_DESIGN_CATEGORY } from "../../../types/architecture";
import {
  cancelKernelTurn,
  openKernelThread,
  submitKernelTurn,
  useKernelThreadStore,
} from "../../../kernel/thread-store";
import { collectCanvasSnapshot } from "../canvas-snapshot";
import { blobToBase64, canvasExportOptions } from "../canvas-export";
import {
  loadArchChatPrefs,
  saveArchChatPrefs,
  type ArchitectureChatPrefs,
} from "./architecture-chat-prefs";

export interface UseArchitectureChatOptions {
  getCanvasApi: () => ExcalidrawImperativeAPI | null;
}

export interface UseArchitectureChatResult {
  sessionId: string | null;
  isRunning: boolean;
  sendError: string | null;
  prefs: ArchitectureChatPrefs;
  updatePrefs: (patch: Partial<ArchitectureChatPrefs>) => void;
  send: (text: string, modelLibraryId?: string) => Promise<boolean>;
  stop: () => Promise<void>;
  newConversation: () => void;
}

export function useArchitectureChat({
  getCanvasApi,
}: UseArchitectureChatOptions): UseArchitectureChatResult {
  const [prefs, setPrefs] = useState<ArchitectureChatPrefs>(loadArchChatPrefs);
  const [sendError, setSendError] = useState<string | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const getCanvasApiRef = useRef(getCanvasApi);
  getCanvasApiRef.current = getCanvasApi;

  const sessionId = prefs.sessionId;
  const isRunning = useKernelThreadStore((s) =>
    sessionId ? Boolean(s.threads[sessionId]?.running) : false,
  );

  useEffect(() => {
    if (sessionId) {
      void openKernelThread(sessionId);
    }
  }, [sessionId]);

  const updatePrefs = useCallback((patch: Partial<ArchitectureChatPrefs>) => {
    const next = { ...prefsRef.current, ...patch };
    prefsRef.current = next;
    saveArchChatPrefs(next);
    setPrefs(next);
  }, []);

  const sessionPromiseRef = useRef<Promise<string> | null>(null);
  const ensureSession = useCallback(async (): Promise<string> => {
    const existing = prefsRef.current.sessionId;
    if (existing) return existing;
    if (sessionPromiseRef.current) return sessionPromiseRef.current;
    const promise = (async () => {
      const created = await invoke<KernelThreadSummary>("kernel_create_thread", {
        kind: "architecture",
        categoryId: ARCH_DESIGN_CATEGORY,
        projectId: null,
        projectPath: null,
        title: "架构对话",
      });
      updatePrefs({ sessionId: created.threadId });
      return created.threadId;
    })();
    sessionPromiseRef.current = promise;
    try {
      return await promise;
    } finally {
      if (sessionPromiseRef.current === promise) sessionPromiseRef.current = null;
    }
  }, [updatePrefs]);

  const collectScreenshotId = useCallback(
    async (canvasApi: ExcalidrawImperativeAPI, targetSessionId: string): Promise<string | null> => {
      const elements = canvasApi.getSceneElements();
      if (elements.length === 0) return null;
      try {
        const blob = await exportToBlob(canvasExportOptions([...elements], canvasApi.getFiles()));
        const imageDataBase64 = await blobToBase64(blob);
        const saved = await invoke<{ imageId: string; mimeType: string }>("save_chat_image", {
          workspaceId: targetSessionId,
          imageDataBase64,
          mimeType: "image/jpeg",
        });
        return saved.imageId;
      } catch (error) {
        console.error("架构画布截图失败，已跳过视觉感知:", error);
        return null;
      }
    },
    [],
  );

  const send = useCallback(
    async (rawText: string, modelLibraryIdOverride?: string): Promise<boolean> => {
      const text = rawText.trim();
      if (!text) return false;
      setSendError(null);
      try {
        const targetSessionId = await ensureSession();
        const currentPrefs = prefsRef.current;
        const canvasApi = getCanvasApiRef.current();

        const imageIds: string[] = [];
        if (currentPrefs.attachScreenshot && canvasApi) {
          const imgId = await collectScreenshotId(canvasApi, targetSessionId);
          if (imgId) imageIds.push(imgId);
        }
        let finalText = text;
        if (currentPrefs.attachSnapshot && canvasApi) {
          const snapshot = collectCanvasSnapshot(canvasApi);
          if (snapshot) {
            finalText = `${finalText}\n\n${snapshot}`;
          }
        }

        void submitKernelTurn({
          threadId: targetSessionId,
          text: finalText,
          imageIds,
          displayImages: imageIds.map((id) => `chat-image://${id}`),
          modelLibraryId: modelLibraryIdOverride ?? currentPrefs.modelLibraryId ?? undefined,
        });
        return true;
      } catch (error) {
        console.error("架构助手消息发送失败:", error);
        setSendError(`架构助手执行失败：${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    },
    [collectScreenshotId, ensureSession],
  );

  const stop = useCallback(async () => {
    const targetSessionId = prefsRef.current.sessionId;
    if (!targetSessionId) return;
    try {
      if (
        !(await cancelKernelTurn(targetSessionId)) &&
        prefsRef.current.sessionId === targetSessionId
      )
        setSendError("没有可停止的回合，生成可能已结束。");
    } catch (error) {
      if (prefsRef.current.sessionId === targetSessionId)
        setSendError(`停止架构助手失败：${String(error)}`);
    }
  }, []);

  const newConversation = useCallback(() => {
    const previousId = prefsRef.current.sessionId;
    if (previousId && useKernelThreadStore.getState().getThreadState(previousId).running) {
      setSendError("当前对话仍在生成中，请先停止后再开新对话。");
      return;
    }
    updatePrefs({ sessionId: null });
    if (!previousId) return;
    useKernelThreadStore.getState().removeThread(previousId);
    void invoke<void>("kernel_delete_thread", { threadId: previousId }).catch((error) => {
      console.error("清理旧架构会话失败:", error);
    });
  }, [updatePrefs]);

  return {
    sessionId,
    isRunning,
    sendError,
    prefs,
    updatePrefs,
    send,
    stop,
    newConversation,
  };
}
