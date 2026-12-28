import { discardDraft } from "../stores/composer-store";
/**
 * `tnbs-agent` 内核线程客户端状态管理（Zustand + Tauri `Channel<KernelStreamPacket>`）。
 *
 * 首次打开先回放已结束回合和输入状态，再用 WatchThread 回放当前回合。
 * 活动回合不在 GetThreadPage 中，只有关闭流后才能用历史替换本地消息。
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import type {
  KernelContextReport,
  KernelStreamPacket,
  KernelThreadInput,
  KernelThreadInputs,
  KernelUserInputRequested,
} from "../types/kernel";
import {
  createKernelChatState,
  errorMessage,
  userInputBlockPending,
  type KernelChatState,
} from "./chat-types";
import { createThreadQueries, getThreadPage, type ThreadQueryStore } from "./thread-queries";
import {
  addOptimisticUserMessage,
  applyKernelThreadEvent,
  beginKernelStream,
  beginKernelWatchStream,
  markKernelStreamEnded,
} from "./chat-reducer";
import { mergeLatestHistory, reconcilePendingUserInput } from "./chat-load";
import { pickApprovalAllowOptionId, useAutoApproveStore } from "./auto-approve";

/** 可通过 `ContinueTurn` 断点续跑的 gRPC 错误码。 */
export const RECOVERABLE_STREAM_CODES = new Set([
  "RESOURCE_EXHAUSTED",
  "DEADLINE_EXCEEDED",
  "UNAVAILABLE",
]);

interface KernelThreadStore extends ThreadQueryStore {
  threads: Record<string, KernelChatState>;
  contextReports: Record<string, KernelContextReport>;
  removeThread: (threadId: string) => void;
}

export const useKernelThreadStore = create<KernelThreadStore>((set, get) => ({
  threads: {},
  contextReports: {},
  getThreadState: (threadId) => get().threads[threadId] ?? createKernelChatState(threadId),
  updateThread: (threadId, updater) =>
    set((state) => {
      const prev = state.threads[threadId] ?? createKernelChatState(threadId);
      const next = updater(prev);
      if (next === prev) return state;
      return { threads: { ...state.threads, [threadId]: next } };
    }),
  setContextReport: (threadId, report) =>
    set((state) => {
      const contextReports = { ...state.contextReports };
      if (report) contextReports[threadId] = report;
      else delete contextReports[threadId];
      return { contextReports };
    }),
  removeThread: (threadId) => {
    streams.delete(threadId);
    discardDraft(threadId);
    useAutoApproveStore.getState().clear(threadId);
    for (const key of autoApproveRejected)
      if (key.startsWith(`${threadId}:`)) autoApproveRejected.delete(key);
    queries.removeThread(threadId);
    set((state) => {
      const threads = { ...state.threads };
      const contextReports = { ...state.contextReports };
      delete threads[threadId];
      delete contextReports[threadId];
      return { threads, contextReports };
    });
  },
}));

const queries = createThreadQueries(useKernelThreadStore.getState);
export const { loadEarlierKernelHistory, refreshKernelContextReport } = queries;

/** 每次打开/提交共用一个生命周期标识。收尾快照和 IPC 回执也必须通过此标识。 */
interface ThreadStream {
  threadId: string;
  closed: boolean;
  inputRevision: number;
}

const streams = new Map<string, ThreadStream>();
const autoApproveInFlight = new Set<string>();
const autoApproveRejected = new Set<string>();

function autoApprovePendingApprovals(threadId: string): void {
  if (!useAutoApproveStore.getState().enabled[threadId]) return;
  const blocks = useKernelThreadStore.getState().getThreadState(threadId).blocks;
  for (const block of blocks) {
    if (block.type !== "userInput" || block.status !== "pending" || block.kind !== "approval")
      continue;
    const key = `${threadId}:${block.callId}`;
    if (autoApproveInFlight.has(key) || autoApproveRejected.has(key)) continue;
    autoApproveInFlight.add(key);
    void resolveKernelUserInput({
      threadId,
      callId: block.callId,
      optionId: pickApprovalAllowOptionId(block.options),
    })
      .then((accepted) => {
        if (!accepted) autoApproveRejected.add(key);
      })
      .catch(() => {
        autoApproveRejected.add(key);
      })
      .finally(() => {
        autoApproveInFlight.delete(key);
      });
  }
}

export function setKernelAutoApprove(threadId: string, enabled: boolean): void {
  useAutoApproveStore.getState().setEnabled(threadId, enabled);
  if (enabled) autoApprovePendingApprovals(threadId);
}

function startStream(threadId: string): ThreadStream {
  queries.invalidateContext(threadId);
  const stream = { threadId, closed: false, inputRevision: 0 };
  streams.set(threadId, stream);
  return stream;
}

function isCurrent(stream: ThreadStream): boolean {
  return streams.get(stream.threadId) === stream;
}

function showSyncError(stream: ThreadStream, label: string, err: unknown): void {
  if (!isCurrent(stream)) return;
  const message = `${label}：${errorMessage(err)}`;
  useKernelThreadStore.getState().updateThread(stream.threadId, (prev) => ({
    ...prev,
    error: prev.error ? `${prev.error}\n${message}` : message,
  }));
}

/** 丢帧后仅恢复内核当前的待回答请求，忽略已被新事件覆盖的快照。 */
async function refreshPending(stream: ThreadStream): Promise<void> {
  const { threadId } = stream;
  const revision = ++stream.inputRevision;
  try {
    const pending = await invoke<KernelUserInputRequested | null>("kernel_get_pending_user_input", {
      threadId,
    });
    if (!isCurrent(stream) || stream.closed || stream.inputRevision !== revision) return;
    const store = useKernelThreadStore.getState();
    store.updateThread(threadId, (prev) => reconcilePendingUserInput(prev, pending));
    autoApprovePendingApprovals(threadId);
  } catch (err) {
    if (!stream.closed && stream.inputRevision === revision)
      showSyncError(stream, "同步待回答请求失败", err);
  }
}

async function refreshThreadSnapshot(stream: ThreadStream): Promise<boolean> {
  const { threadId } = stream;
  const [detail, pending, inputs] = await Promise.allSettled([
    getThreadPage(threadId),
    invoke<KernelUserInputRequested | null>("kernel_get_pending_user_input", { threadId }),
    stream.closed ? null : invoke<KernelThreadInputs>("kernel_get_thread_inputs", { threadId }),
  ]);
  if (!isCurrent(stream)) return false;
  const store = useKernelThreadStore.getState();
  const active = inputs.status === "fulfilled" ? inputs.value : null;
  const request = pending.status === "fulfilled" ? pending.value : null;
  const wasActive = Boolean(active?.turnId || request);
  store.updateThread(threadId, (prev) => {
    let state = detail.status === "fulfilled" ? mergeLatestHistory(prev, detail.value) : prev;
    if (active) {
      state = {
        ...state,
        turnId: active.turnId || state.turnId,
        pendingSteers: active.inputs.filter((i) => i.status === "pending"),
      };
    }
    // 历史页只含已结束回合，历史 pending 不再有效。直播期间只能以当前请求为准。
    // 活动快照与首个 Watch 事件之间不能再次提交，终态对账则不能复活已关闭的流。
    if (wasActive && !stream.closed) state = { ...state, running: true };
    return reconcilePendingUserInput(state, request);
  });
  if (!stream.closed) autoApprovePendingApprovals(threadId);
  if (detail.status === "rejected") showSyncError(stream, "加载会话历史失败", detail.reason);
  if (pending.status === "rejected") showSyncError(stream, "同步待回答请求失败", pending.reason);
  if (inputs.status === "rejected") showSyncError(stream, "同步纠偏状态失败", inputs.reason);
  if (detail.status === "fulfilled")
    queries.syncContext(threadId, Boolean(detail.value.nextPageToken));
  return wasActive;
}

async function runStream(
  stream: ThreadStream,
  start: (channel: Channel<KernelStreamPacket>) => Promise<void>,
  wasActive = false,
): Promise<void> {
  const { threadId } = stream;
  const store = useKernelThreadStore.getState();
  const channel = new Channel<KernelStreamPacket>();
  channel.onmessage = (packet) => {
    if (!isCurrent(stream) || stream.closed) return;
    const current = store.getThreadState(threadId);
    if (packet.packet === "event") {
      const ev = packet.payload;
      if (ev.threadId !== threadId || ev.sequence <= current.lastSequence) return;
      store.updateThread(threadId, (prev) => applyKernelThreadEvent(prev, ev));
      if (ev.kind === "userInputRequested") autoApprovePendingApprovals(threadId);
      if (
        ev.kind === "userInputRequested" ||
        ev.kind === "userInputResolved" ||
        !store.getThreadState(threadId).running
      )
        stream.inputRevision++;
      if (ev.kind === "eventsDropped") void refreshPending(stream);
      return;
    }

    stream.closed = true;
    const failure = packet.packet === "streamError" ? packet.payload : null;
    store.updateThread(threadId, (prev) => ({
      ...markKernelStreamEnded(prev, failure?.codeName ?? prev.streamErrorCode),
      error: failure
        ? failure.codeName === "CANCELLED"
          ? null
          : `${failure.codeName}: ${failure.message}`
        : prev.error,
    }));
    // 读取历史后、WatchThread 挂载前恰好收尾的回合不会有回放事件。
    if (current.streamHadEvents || failure || wasActive) void refreshThreadSnapshot(stream);
  };
  try {
    await start(channel);
  } catch (err) {
    // 宿主转发 streamError 后还会 reject，避免第二次收尾把取消误报为错误。
    if (!isCurrent(stream) || stream.closed) return;
    stream.closed = true;
    const message = errorMessage(err);
    const cancelled = message.startsWith("CANCELLED:");
    store.updateThread(threadId, (prev) => ({
      ...markKernelStreamEnded(prev, cancelled ? "CANCELLED" : null),
      error: cancelled ? null : message,
    }));
  }
}

export async function openKernelThread(threadId: string): Promise<void> {
  const store = useKernelThreadStore.getState();
  // 切回正在执行的线程（包括架构助手刚建会话后触发的 effect）复用原 Channel。
  if (store.getThreadState(threadId).running && streams.has(threadId)) return;
  const stream = startStream(threadId);
  store.updateThread(threadId, (prev) => (prev.streamErrorCode ? prev : { ...prev, error: null }));
  const wasActive = await refreshThreadSnapshot(stream);
  if (!isCurrent(stream)) return;
  store.updateThread(threadId, beginKernelWatchStream);
  await runStream(
    stream,
    (onEvent) => invoke<void>("kernel_watch_thread", { threadId, onEvent }),
    wasActive,
  );
}

function executeTurn(
  threadId: string,
  start: (channel: Channel<KernelStreamPacket>) => Promise<void>,
  message?: { text: string; images: string[] },
): Promise<void> {
  const store = useKernelThreadStore.getState();
  if (store.getThreadState(threadId).running) {
    store.updateThread(threadId, (prev) => ({ ...prev, error: "当前回合仍在执行，请等待结束。" }));
    return Promise.resolve();
  }
  const stream = startStream(threadId);
  store.updateThread(threadId, (prev) => {
    const state = beginKernelStream(prev);
    return message ? addOptimisticUserMessage(state, message.text, message.images) : state;
  });
  return runStream(stream, start);
}

export async function submitKernelTurn(params: {
  threadId: string;
  text: string;
  imageIds?: string[];
  modelLibraryId?: string;
}): Promise<void> {
  const { threadId, text, imageIds, modelLibraryId } = params;
  return executeTurn(
    threadId,
    (onEvent) =>
      invoke<void>("kernel_submit_turn", {
        threadId,
        text,
        imageIds: imageIds?.length ? imageIds : null,
        modelLibraryId: modelLibraryId ?? null,
        onEvent,
      }),
    { text, images: imageIds?.map((id) => "chat-image://" + id) ?? [] },
  );
}

export async function continueKernelTurn(threadId: string, modelLibraryId?: string): Promise<void> {
  return executeTurn(threadId, (onEvent) =>
    invoke<void>("kernel_continue_turn", {
      threadId,
      modelLibraryId: modelLibraryId ?? null,
      onEvent,
    }),
  );
}

export async function compactKernelThread(
  threadId: string,
  modelLibraryId?: string,
): Promise<void> {
  return executeTurn(threadId, (onEvent) =>
    invoke<void>("kernel_compact_thread", {
      threadId,
      modelLibraryId: modelLibraryId ?? null,
      onEvent,
    }),
  );
}

export async function cancelKernelTurn(threadId: string): Promise<boolean> {
  return invoke<boolean>("kernel_cancel_turn", { threadId });
}

export async function steerKernelTurn(threadId: string, text: string): Promise<KernelThreadInput> {
  const stream = streams.get(threadId);
  const state = useKernelThreadStore.getState().getThreadState(threadId);
  if (!state.running || !state.turnId) throw new Error("当前没有可纠偏的回合");
  const requestId = crypto.randomUUID();
  const input = await invoke<KernelThreadInput>("kernel_steer_turn", {
    threadId,
    expectedTurnId: state.turnId,
    requestId,
    text,
  });
  if (!stream || !isCurrent(stream) || input.status !== "pending") return input;
  useKernelThreadStore.getState().updateThread(threadId, (prev) => {
    // userMessage 可能先于 SteerTurn 的回执到达。
    if (
      !prev.running ||
      prev.turnId !== state.turnId ||
      prev.blocks.some(
        (b) => b.type === "user" && b.turnId === state.turnId && b.requestId === requestId,
      )
    )
      return prev;
    return { ...prev, pendingSteers: [...prev.pendingSteers, input] };
  });
  return input;
}

export async function cancelKernelPendingInput(threadId: string, requestId: string): Promise<void> {
  const stream = streams.get(threadId);
  const state = useKernelThreadStore.getState().getThreadState(threadId);
  if (!state.turnId) throw new Error("当前没有可撤回纠偏的回合");
  const input = await invoke<KernelThreadInput>("kernel_cancel_pending_input", {
    threadId,
    expectedTurnId: state.turnId,
    requestId,
  });
  if (!stream || !isCurrent(stream)) return;
  if (input.status === "pending") throw new Error("纠偏仍在等待处理，撤回未生效");
  useKernelThreadStore.getState().updateThread(threadId, (prev) => ({
    ...prev,
    pendingSteers: prev.pendingSteers.filter((i) => i.origin?.requestId !== requestId),
  }));
  if (input.status !== "cancelled") throw new Error(`纠偏已不可撤回（${input.status}）`);
}

export async function resolveKernelUserInput(params: {
  threadId: string;
  callId: string;
  optionId?: string;
  text?: string;
}): Promise<boolean> {
  const stream = streams.get(params.threadId);
  const pending = useKernelThreadStore
    .getState()
    .getThreadState(params.threadId)
    .blocks.find((b) => userInputBlockPending(b) && b.callId === params.callId);
  const accepted = await invoke<boolean>("kernel_resolve_user_input", {
    threadId: params.threadId,
    callId: params.callId,
    optionId: params.optionId ?? null,
    text: params.text ?? null,
  });
  if (accepted && pending && stream && isCurrent(stream)) {
    stream.inputRevision++;
    useKernelThreadStore.getState().updateThread(params.threadId, (prev) => ({
      ...prev,
      blocks: prev.blocks.map((block) =>
        userInputBlockPending(block) && block.id === pending.id
          ? {
              ...block,
              status: "answered",
              selectedOptionId: params.optionId ?? block.selectedOptionId,
              answer: params.text ?? block.answer,
            }
          : block,
      ),
    }));
  }
  return accepted;
}
