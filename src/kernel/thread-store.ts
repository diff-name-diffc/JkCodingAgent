/**
 * `tnbs-agent` 内核线程客户端状态管理（Zustand + Tauri `Channel<KernelStreamPacket>`）。
 *
 * 严格遵循 `grpc-multi-client.md` 打开/重连 4 步协议：
 * 1. `kernel_get_thread` 回放历史；
 * 2. 如线程正在运行则挂载 `kernel_watch_thread`；
 * 3. 并行拉取 `kernel_get_pending_user_input` + `kernel_get_thread_inputs`；
 * 4. 事件流结束后回源 `kernel_get_thread` + `kernel_get_context_report`。
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import type {
  KernelContextReport,
  KernelStreamPacket,
  KernelThreadDetail,
  KernelThreadInput,
  KernelThreadInputs,
  KernelUserInputRequested,
} from "../types/kernel";
import { createKernelChatState, type KernelChatState } from "./chat-types";
import {
  addOptimisticUserMessage,
  applyKernelThreadEvent,
  beginKernelStream,
  beginKernelWatchStream,
  markKernelStreamEnded,
} from "./chat-reducer";
import { findAutoApproveOption, loadKernelTurnItems, reconcilePendingUserInput } from "./chat-load";

/** 可通过 `ContinueTurn` 断点续跑的 gRPC 错误码。 */
export const RECOVERABLE_STREAM_CODES = new Set([
  "RESOURCE_EXHAUSTED",
  "DEADLINE_EXCEEDED",
  "UNAVAILABLE",
]);

interface KernelThreadStore {
  threads: Record<string, KernelChatState>;
  contextReports: Record<string, KernelContextReport>;
  autoApproveThreads: Record<string, boolean>;
  getThreadState: (threadId: string) => KernelChatState;
  updateThread: (threadId: string, updater: (prev: KernelChatState) => KernelChatState) => void;
  setContextReport: (threadId: string, report: KernelContextReport) => void;
  setAutoApprove: (threadId: string, enabled: boolean) => void;
  removeThread: (threadId: string) => void;
}

export const useKernelThreadStore = create<KernelThreadStore>((set, get) => ({
  threads: {},
  contextReports: {},
  autoApproveThreads: {},
  getThreadState: (threadId) => get().threads[threadId] ?? createKernelChatState(threadId),
  updateThread: (threadId, updater) =>
    set((state) => {
      const prev = state.threads[threadId] ?? createKernelChatState(threadId);
      const next = updater(prev);
      if (next === prev) return state;
      return { threads: { ...state.threads, [threadId]: next } };
    }),
  setContextReport: (threadId, report) =>
    set((state) => ({ contextReports: { ...state.contextReports, [threadId]: report } })),
  setAutoApprove: (threadId, enabled) => {
    set((state) => ({
      autoApproveThreads: { ...state.autoApproveThreads, [threadId]: enabled },
    }));
    if (enabled) {
      void autoApprovePendingForThread(threadId);
    }
  },
  removeThread: (threadId) => {
    activeStreamTokens.delete(threadId);
    threadNavTokens.delete(threadId);
    set((state) => {
      const threads = { ...state.threads };
      const contextReports = { ...state.contextReports };
      const autoApproveThreads = { ...state.autoApproveThreads };
      delete threads[threadId];
      delete contextReports[threadId];
      delete autoApproveThreads[threadId];
      return { threads, contextReports, autoApproveThreads };
    });
  },
}));

const activeStreamTokens = new Map<string, number>();
let streamTokenCounter = 0;
const threadNavTokens = new Map<string, number>();
let navTokenCounter = 0;
const autoApproveInFlight = new Set<string>();

async function autoApprovePendingForThread(threadId: string): Promise<void> {
  const store = useKernelThreadStore.getState();
  if (!store.autoApproveThreads[threadId]) return;
  const blocks = store.getThreadState(threadId).blocks;
  for (const block of blocks) {
    if (block.type !== "userInput") continue;
    const option = findAutoApproveOption(block);
    if (!option) continue;
    const key = `${threadId}:${block.callId}`;
    if (autoApproveInFlight.has(key)) continue;
    autoApproveInFlight.add(key);
    try {
      await resolveKernelUserInput({
        threadId,
        callId: block.callId,
        optionId: option.id,
        answerLabel: `已免审放行（${option.label}）`,
      });
    } catch (err) {
      console.warn("免审自动放行审批失败:", err);
    } finally {
      autoApproveInFlight.delete(key);
    }
  }
}

function bumpNavToken(threadId: string): number {
  const token = ++navTokenCounter;
  threadNavTokens.set(threadId, token);
  return token;
}

function makeChannel(threadId: string, token: number): Channel<KernelStreamPacket> {
  const channel = new Channel<KernelStreamPacket>();
  channel.onmessage = (packet) => {
    if (activeStreamTokens.get(threadId) !== token) return;
    const store = useKernelThreadStore.getState();
    if (packet.packet === "event") {
      store.updateThread(threadId, (prev) => applyKernelThreadEvent(prev, packet.payload));
      if (packet.payload.kind === "userInputRequested") {
        void autoApprovePendingForThread(threadId);
      }
      if (store.getThreadState(threadId).needsReload) {
        void refreshThreadSnapshot(threadId);
      }
    } else if (packet.packet === "end") {
      const hadEvents = store.getThreadState(threadId).streamHadEvents;
      store.updateThread(threadId, (prev) => markKernelStreamEnded(prev, null));
      if (hadEvents) {
        void refreshThreadSnapshot(threadId);
      }
    } else if (packet.packet === "streamError") {
      const { codeName, message } = packet.payload;
      store.updateThread(threadId, (prev) => ({
        ...markKernelStreamEnded(prev, codeName),
        error: `${codeName}: ${message}`,
      }));
      void refreshThreadSnapshot(threadId);
    }
  };
  return channel;
}

export async function refreshThreadSnapshot(
  threadId: string,
  expectedNavToken?: number,
): Promise<void> {
  const store = useKernelThreadStore.getState();
  try {
    const [detail, report, pending] = await Promise.all([
      invoke<KernelThreadDetail>("kernel_get_thread", { threadId }),
      invoke<KernelContextReport>("kernel_get_context_report", { threadId }).catch(() => null),
      invoke<KernelUserInputRequested | null>("kernel_get_pending_user_input", { threadId }).catch(
        () => null,
      ),
    ]);
    if (expectedNavToken !== undefined && threadNavTokens.get(threadId) !== expectedNavToken) {
      return;
    }
    store.updateThread(threadId, (prev) =>
      reconcilePendingUserInput(loadKernelTurnItems(prev, detail.turns), pending),
    );
    if (report) store.setContextReport(threadId, report);
    if (pending) {
      void autoApprovePendingForThread(threadId);
    }
  } catch (err) {
    console.error("同步内核线程快照失败:", err);
  }
}

/**
 * 打开/重连线程（对齐 `rust-intro` 内核重放契约）：
 * - `GetThread` 仅返回已结束回合（`history_marker` 排除运行中操作）；
 * - `WatchThread` 从 sequence 0 完整回放当前活动回合（空闲线程立即返回空流）；
 * 因此每次打开线程都无条件挂载 `WatchThread`，不再依赖前端列表缓存的 `isRunning`。
 */
export async function openKernelThread(threadId: string): Promise<void> {
  const navToken = bumpNavToken(threadId);
  activeStreamTokens.delete(threadId);
  const store = useKernelThreadStore.getState();
  await refreshThreadSnapshot(threadId, navToken);
  if (threadNavTokens.get(threadId) !== navToken) return;
  try {
    const inputs = await invoke<KernelThreadInputs>("kernel_get_thread_inputs", { threadId });
    if (threadNavTokens.get(threadId) !== navToken) return;
    store.updateThread(threadId, (prev) => ({
      ...prev,
      turnId: inputs.turnId || prev.turnId,
      pendingSteers: inputs.inputs.filter((i) => i.status === "pending"),
    }));
  } catch {
    // 线程可能尚无回合
  }
  if (threadNavTokens.get(threadId) !== navToken) return;
  await watchKernelThread(threadId, navToken);
}

export async function watchKernelThread(threadId: string, navToken?: number): Promise<void> {
  if (navToken !== undefined && threadNavTokens.get(threadId) !== navToken) return;
  const token = ++streamTokenCounter;
  activeStreamTokens.set(threadId, token);
  useKernelThreadStore.getState().updateThread(threadId, beginKernelWatchStream);
  const onEvent = makeChannel(threadId, token);
  try {
    await invoke<void>("kernel_watch_thread", { threadId, onEvent });
  } catch (err) {
    if (activeStreamTokens.get(threadId) === token) {
      useKernelThreadStore
        .getState()
        .updateThread(threadId, (prev) => markKernelStreamEnded(prev, prev.streamErrorCode));
      console.warn("watchKernelThread 结束:", err);
    }
  }
}

export async function submitKernelTurn(params: {
  threadId: string;
  text: string;
  imageIds?: string[];
  modelLibraryId?: string;
  extraInstructions?: string;
  displayImages?: string[];
}): Promise<void> {
  const { threadId, text, imageIds, modelLibraryId, extraInstructions, displayImages } = params;
  bumpNavToken(threadId);
  const token = ++streamTokenCounter;
  activeStreamTokens.set(threadId, token);
  const store = useKernelThreadStore.getState();
  store.updateThread(threadId, (prev) =>
    beginKernelStream(addOptimisticUserMessage(prev, text, displayImages ?? [])),
  );
  const onEvent = makeChannel(threadId, token);
  try {
    await invoke<void>("kernel_submit_turn", {
      threadId,
      text,
      imageIds: imageIds?.length ? imageIds : null,
      modelLibraryId: modelLibraryId ?? null,
      extraInstructions: extraInstructions ?? null,
      autoApprove: Boolean(store.autoApproveThreads[threadId]),
      debug: false,
      onEvent,
    });
  } catch (err) {
    if (activeStreamTokens.get(threadId) === token) {
      const msg = err instanceof Error ? err.message : String(err);
      store.updateThread(threadId, (prev) => ({
        ...markKernelStreamEnded(prev, prev.streamErrorCode),
        error: prev.error ?? msg,
      }));
    }
  }
}

export async function continueKernelTurn(threadId: string, modelLibraryId?: string): Promise<void> {
  bumpNavToken(threadId);
  const token = ++streamTokenCounter;
  activeStreamTokens.set(threadId, token);
  useKernelThreadStore.getState().updateThread(threadId, beginKernelStream);
  const onEvent = makeChannel(threadId, token);
  try {
    await invoke<void>("kernel_continue_turn", {
      threadId,
      modelLibraryId: modelLibraryId ?? null,
      autoApprove: Boolean(useKernelThreadStore.getState().autoApproveThreads[threadId]),
      debug: false,
      onEvent,
    });
  } catch (err) {
    if (activeStreamTokens.get(threadId) === token) {
      const msg = err instanceof Error ? err.message : String(err);
      useKernelThreadStore.getState().updateThread(threadId, (prev) => ({
        ...markKernelStreamEnded(prev, prev.streamErrorCode),
        error: prev.error ?? msg,
      }));
    }
  }
}

export async function compactKernelThread(
  threadId: string,
  modelLibraryId?: string,
): Promise<void> {
  bumpNavToken(threadId);
  const token = ++streamTokenCounter;
  activeStreamTokens.set(threadId, token);
  useKernelThreadStore.getState().updateThread(threadId, beginKernelStream);
  const onEvent = makeChannel(threadId, token);
  try {
    await invoke<void>("kernel_compact_thread", {
      threadId,
      modelLibraryId: modelLibraryId ?? null,
      onEvent,
    });
  } catch (err) {
    if (activeStreamTokens.get(threadId) === token) {
      const msg = err instanceof Error ? err.message : String(err);
      useKernelThreadStore.getState().updateThread(threadId, (prev) => ({
        ...markKernelStreamEnded(prev, prev.streamErrorCode),
        error: prev.error ?? msg,
      }));
    }
  }
}

export async function cancelKernelTurn(threadId: string): Promise<boolean> {
  return invoke<boolean>("kernel_cancel_turn", { threadId });
}

export async function steerKernelTurn(threadId: string, text: string): Promise<KernelThreadInput> {
  const state = useKernelThreadStore.getState().getThreadState(threadId);
  const requestId = crypto.randomUUID();
  const input = await invoke<KernelThreadInput>("kernel_steer_turn", {
    threadId,
    expectedTurnId: state.turnId ?? "",
    requestId,
    text,
  });
  useKernelThreadStore.getState().updateThread(threadId, (prev) => ({
    ...prev,
    pendingSteers: [
      ...prev.pendingSteers.filter((i) => i.origin?.requestId !== requestId),
      ...(input.status === "pending" ? [input] : []),
    ],
  }));
  return input;
}

export async function cancelKernelPendingInput(threadId: string, requestId: string): Promise<void> {
  const state = useKernelThreadStore.getState().getThreadState(threadId);
  await invoke<KernelThreadInput>("kernel_cancel_pending_input", {
    threadId,
    expectedTurnId: state.turnId ?? "",
    requestId,
  });
  useKernelThreadStore.getState().updateThread(threadId, (prev) => ({
    ...prev,
    pendingSteers: prev.pendingSteers.filter((i) => i.origin?.requestId !== requestId),
  }));
}

export async function resolveKernelUserInput(params: {
  threadId: string;
  callId: string;
  optionId?: string;
  text?: string;
  answerLabel?: string;
}): Promise<boolean> {
  const accepted = await invoke<boolean>("kernel_resolve_user_input", {
    threadId: params.threadId,
    callId: params.callId,
    optionId: params.optionId ?? null,
    text: params.text ?? null,
  });
  if (accepted) {
    useKernelThreadStore.getState().updateThread(params.threadId, (prev) => ({
      ...prev,
      blocks: prev.blocks.map((block) =>
        block.type === "userInput" && block.callId === params.callId
          ? {
              ...block,
              status: "answered",
              selectedOptionId: params.optionId ?? block.selectedOptionId,
              answer: params.answerLabel ?? params.text ?? block.answer,
            }
          : block,
      ),
    }));
  }
  return accepted;
}
