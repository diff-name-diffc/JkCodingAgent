import { invoke } from "@tauri-apps/api/core";
import type { KernelContextReport, KernelThreadDetail } from "../types/kernel";
import { prependEarlierHistory } from "./chat-load";
import { errorMessage, type KernelChatState } from "./chat-types";

export interface ThreadQueryStore {
  getThreadState: (threadId: string) => KernelChatState;
  updateThread: (threadId: string, updater: (prev: KernelChatState) => KernelChatState) => void;
  setContextReport: (threadId: string, report: KernelContextReport | null) => void;
}

export async function getThreadPage(
  threadId: string,
  pageToken?: string,
): Promise<KernelThreadDetail> {
  const page = await invoke<KernelThreadDetail>("kernel_get_thread", { threadId, pageToken });
  if (page.threadId && page.threadId !== threadId) throw new Error("返回的历史不属于当前会话");
  if (pageToken && page.nextPageToken === pageToken) throw new Error("历史分页游标未前进");
  return page;
}

/** 历史游标与上下文报告有不同的有效期。换流只废弃旧用量，删除会话时两类请求都失效。 */
export function createThreadQueries(getStore: () => ThreadQueryStore) {
  const historyRequests = new Map<string, Promise<void>>();
  const contextRequests = new Map<string, Promise<void>>();

  /** 历史翻页独立于当前回合，即使跨过换流，也只在同一个历史边界前插。 */
  function loadEarlierKernelHistory(threadId: string): Promise<void> {
    const store = getStore();
    const { nextPageToken, loadingHistory } = store.getThreadState(threadId);
    if (!nextPageToken) return Promise.resolve();
    const pending = historyRequests.get(threadId);
    if (loadingHistory && pending) return pending;
    const finish = (change: (state: KernelChatState) => KernelChatState) => {
      if (historyRequests.get(threadId) !== task) return;
      store.updateThread(threadId, (state) =>
        state.nextPageToken === nextPageToken ? change(state) : state,
      );
    };
    const task = getThreadPage(threadId, nextPageToken)
      .then((page) => finish((state) => prependEarlierHistory(state, page)))
      .catch((err) =>
        finish((state) => ({ ...state, loadingHistory: false, historyError: errorMessage(err) })),
      )
      .finally(() => {
        if (historyRequests.get(threadId) === task) historyRequests.delete(threadId);
      });
    historyRequests.set(threadId, task);
    store.updateThread(threadId, (prev) => ({ ...prev, loadingHistory: true, historyError: null }));
    return task;
  }

  /** 内核计算上下文用量会读取全部历史，长线程仅按用户请求执行。 */
  function refreshKernelContextReport(threadId: string): Promise<void> {
    const pending = contextRequests.get(threadId);
    if (pending) return pending;
    const task = invoke<KernelContextReport>("kernel_get_context_report", { threadId })
      .then((report) => {
        if (contextRequests.get(threadId) === task) getStore().setContextReport(threadId, report);
      })
      .finally(() => {
        if (contextRequests.get(threadId) === task) contextRequests.delete(threadId);
      });
    contextRequests.set(threadId, task);
    return task;
  }

  function invalidateContext(threadId: string) {
    contextRequests.delete(threadId);
  }

  function removeThread(threadId: string) {
    historyRequests.delete(threadId);
    invalidateContext(threadId);
  }

  function syncContext(threadId: string, paged: boolean) {
    invalidateContext(threadId);
    if (paged) getStore().setContextReport(threadId, null);
    else
      void refreshKernelContextReport(threadId).catch((err) =>
        console.warn("同步上下文用量失败", err),
      );
  }

  return {
    loadEarlierKernelHistory,
    refreshKernelContextReport,
    invalidateContext,
    removeThread,
    syncContext,
  };
}
