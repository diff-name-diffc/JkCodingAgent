import { useEffect, useRef, useState, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import { exportToBlob } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { KernelThreadSummary } from "../../../types";
import {
  openKernelThread,
  submitKernelTurn,
  useKernelThreadStore,
} from "../../../kernel/thread-store";
import { collectCanvasSnapshot } from "../canvas-snapshot";
import { canvasExportOptions } from "../canvas-export";
import { saveChatImage } from "../../chat/attachments";
import { loadArchChatPrefs, saveArchChatPrefs } from "./architecture-chat-prefs";

export function useArchitectureChat(apiRef: RefObject<ExcalidrawImperativeAPI | null>) {
  const [prefs, setPrefs] = useState(loadArchChatPrefs);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const { sessionId } = prefs;
  const running = useKernelThreadStore((s) => !!(sessionId && s.threads[sessionId]?.running));

  useEffect(() => {
    if (sessionId) void openKernelThread(sessionId);
  }, [sessionId]);

  useEffect(() => saveArchChatPrefs(prefs), [prefs]);

  function updatePrefs(patch: Partial<typeof prefs>) {
    setPrefs((current) => ({ ...current, ...patch }));
  }

  async function run(action: () => Promise<void>) {
    if (locked.current || running) return;
    locked.current = true;
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      setError(String(cause));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function send(text: string, modelLibraryId?: string) {
    return run(async () => {
      const api = apiRef.current;
      if ((prefs.attachSnapshot || prefs.attachScreenshot) && !api)
        throw new Error("画板尚未就绪，请稍后重试或取消附加画板内容。");

      // 先锁定同一时刻的图形和文字。勾选的截图导出失败时保留输入，避免发送缺失的上下文。
      const snapshot = prefs.attachSnapshot && api ? collectCanvasSnapshot(api) : "";
      const elements = api?.getSceneElements();
      const screenshot =
        prefs.attachScreenshot && api && elements?.length
          ? await exportToBlob(canvasExportOptions([...elements], api.getFiles()))
          : null;

      let threadId = sessionId;
      if (!threadId) {
        const created = await invoke<KernelThreadSummary>("kernel_create_thread", {
          kind: "architecture",
          title: "架构对话",
        });
        threadId = created.threadId;
        updatePrefs({ sessionId: threadId });
      }
      const imageIds = screenshot ? [await saveChatImage(threadId, screenshot)] : [];
      if (useKernelThreadStore.getState().getThreadState(threadId).running)
        throw new Error("当前回合仍在执行，请等待结束。");
      void submitKernelTurn({
        threadId,
        text: snapshot ? `${text}\n\n${snapshot}` : text,
        imageIds,
        modelLibraryId,
      });
      setInput("");
    });
  }

  function newConversation() {
    return run(async () => {
      if (sessionId) {
        const confirmed = await confirm("将删除当前助手会话及附件，画板内容保留。", {
          title: "新建架构对话",
          kind: "warning",
        });
        if (!confirmed) return;
        await invoke<void>("kernel_delete_thread", { threadId: sessionId });
        useKernelThreadStore.getState().removeThread(sessionId);
        updatePrefs({ sessionId: null });
      }
      setInput("");
    });
  }

  return { prefs, updatePrefs, input, setInput, busy, running, error, send, newConversation };
}
