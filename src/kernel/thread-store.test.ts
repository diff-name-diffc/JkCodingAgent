import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KernelStreamPacket, KernelThreadInput } from "../types/kernel";
import {
  cancelKernelPendingInput,
  loadEarlierKernelHistory,
  openKernelThread,
  refreshKernelContextReport,
  resolveKernelUserInput,
  setKernelAutoApprove,
  steerKernelTurn,
  submitKernelTurn,
  useKernelThreadStore,
} from "./thread-store";
import { useAutoApproveStore } from "./auto-approve";

const { invoke } = vi.hoisted(() => ({
  invoke: vi.fn<(cmd: string, args: Record<string, unknown>) => Promise<unknown>>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const threadId = "thread";
const turnId = "turn";
const store = useKernelThreadStore.getState;
const current = () => store().getThreadState(threadId);
const submit = () => submitKernelTurn({ threadId, text: "问题" });
const approval = {
  callId: "request",
  kind: "approval",
  question: "继续执行？",
  timeoutMs: 4000,
  options: [
    { id: "option_1", label: "拒绝执行", description: null, recommended: true },
    { id: "option_2", label: "允许执行", description: null, recommended: false },
  ],
};
type Channel = { onmessage: (packet: KernelStreamPacket) => void };
let channel: Channel;
let replies: Record<string, unknown>;
function emit(
  kind: string,
  data: Record<string, unknown> = {},
  sequence = current().lastSequence + 1,
) {
  channel.onmessage({
    packet: "event",
    payload: { threadId, eventId: turnId, timestamp: "", sequence, kind, data },
  });
}
const count = (command: string) => invoke.mock.calls.filter(([cmd]) => cmd === command).length;
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function page(nextPageToken: string | null, ...ids: string[]) {
  return {
    threadId,
    nextPageToken,
    turns: ids.map((turnId) => ({
      id: "shared",
      turnId,
      timestamp: null,
      agentMessage: { text: turnId, subagentId: null },
    })),
  };
}

beforeEach(() => {
  replies = {
    kernel_get_thread: page(null),
    kernel_get_context_report: { activeContextTokens: 1 },
    kernel_get_pending_user_input: null,
    kernel_get_thread_inputs: { turnId: "", accepting: false, inputs: [] },
  };
  invoke.mockReset().mockImplementation(async (cmd, args) => {
    if (args.onEvent) channel = args.onEvent as Channel;
    if (replies[cmd] instanceof Error) throw replies[cmd];
    return replies[cmd];
  });
});
afterEach(() => store().removeThread(threadId));

describe("按页回放与实时流并行", () => {
  it("同游标只请求一次，按完整回合去重，前插保留现有消息键及对象", async () => {
    replies.kernel_get_thread = page("before-3", "3", "4");
    await openKernelThread(threadId);
    const anchors = current().blocks;
    expect(current()).toMatchObject({ nextPageToken: "before-3", hasPagedHistory: true });
    expect(count("kernel_get_thread")).toBe(1);
    const earlier = deferred<ReturnType<typeof page>>();
    replies.kernel_get_thread = earlier.promise;
    const first = loadEarlierKernelHistory(threadId);
    expect(loadEarlierKernelHistory(threadId)).toBe(first);
    expect(current().loadingHistory).toBe(true);
    expect(invoke).toHaveBeenLastCalledWith("kernel_get_thread", {
      threadId,
      pageToken: "before-3",
    });
    earlier.resolve(page(null, "1", "2", "3"));
    await first;
    expect(current()).toMatchObject({
      nextPageToken: null,
      hasPagedHistory: true,
      loadingHistory: false,
    });
    expect(current().blocks.map((b) => b.turnId)).toEqual(["1", "2", "3", "4"]);
    expect(new Set(current().blocks.map((b) => b.id)).size).toBe(4);
    expect(current().blocks[2]).toBe(anchors[0]);
    expect(current().blocks[3]).toBe(anchors[1]);
    await loadEarlierKernelHistory(threadId);
    expect(count("kernel_get_thread")).toBe(2);
  });

  it("翻页时启动新回合，较晚返回的旧历史不覆盖草稿、序号、当前审批", async () => {
    replies.kernel_get_thread = page("p", "2");
    await openKernelThread(threadId);
    const earlier = deferred<ReturnType<typeof page>>();
    replies.kernel_get_thread = earlier.promise;
    const request = loadEarlierKernelHistory(threadId);
    await submit();
    emit("turnStarted", { turnId });
    emit("agentMessageDelta", { itemId: "shared", delta: "草" });
    emit("userInputRequested", approval);
    const live = current();
    earlier.resolve(page(null, "1"));
    await request;
    expect(current()).toMatchObject({
      running: true,
      turnId,
      lastSequence: live.lastSequence,
      streamId: live.streamId,
    });
    expect(current().blocks.slice(1)).toEqual(live.blocks);
    emit("agentMessageDelta", { itemId: "shared", delta: "稿" });
    expect(current().blocks.slice(-2)).toMatchObject([
      { text: "草稿", streaming: true },
      { status: "pending" },
    ]);
  });

  it("重入与流收尾仅覆盖最新回合，仍保留展开过的旧页和它的游标", async () => {
    replies.kernel_get_thread = page("before-3", "3", "4");
    await openKernelThread(threadId);
    replies.kernel_get_thread = page("before-1", "1", "2");
    await loadEarlierKernelHistory(threadId);
    const first = current().blocks[0];
    replies.kernel_get_thread = page("before-4", "4", "5");
    await openKernelThread(threadId);
    expect(current().blocks.map((b) => b.turnId)).toEqual(["1", "2", "3", "4", "5"]);
    await submit();
    emit("turnStarted", { turnId });
    emit("userMessage", { message: "问题" });
    replies.kernel_get_thread = page("before-5", "5", turnId);
    channel.onmessage({ packet: "end" });
    await flush();
    expect(current().blocks[0]).toBe(first);
    expect(current().blocks.map((b) => b.turnId)).toEqual(["1", "2", "3", "4", "5", turnId]);
    expect(current().nextPageToken).toBe("before-1");
    expect(count("kernel_get_context_report")).toBe(0);
  });

  it("重入时旧翻页响应只允许落到相同的边界，删除后不复活", async () => {
    replies.kernel_get_thread = page("before-2", "2");
    await openKernelThread(threadId);
    const earlier = deferred<ReturnType<typeof page>>();
    replies.kernel_get_thread = earlier.promise;
    const request = loadEarlierKernelHistory(threadId);
    replies.kernel_get_thread = page("before-9", "9");
    await openKernelThread(threadId);
    earlier.resolve(page(null, "1"));
    await request;
    expect(current()).toMatchObject({ nextPageToken: "before-9", loadingHistory: false });
    expect(current().blocks).toMatchObject([{ turnId: "9" }]);
    const removed = loadEarlierKernelHistory(threadId);
    store().removeThread(threadId);
    await removed;
    expect(store().threads[threadId]).toBeUndefined();
  });

  it("网络错误及游标未前进都允许重试，不覆盖当前流的错误", async () => {
    replies.kernel_get_thread = page("p", "2");
    await openKernelThread(threadId);
    replies.kernel_get_thread = new Error("读取失败");
    await loadEarlierKernelHistory(threadId);
    expect(current()).toMatchObject({
      error: null,
      historyError: "读取失败",
      nextPageToken: "p",
      loadingHistory: false,
    });
    replies.kernel_get_thread = page("p", "1");
    await loadEarlierKernelHistory(threadId);
    expect(current().historyError).toContain("游标");
    replies.kernel_get_thread = page(null, "1");
    await loadEarlierKernelHistory(threadId);
    expect(current()).toMatchObject({ historyError: null, nextPageToken: null });
    expect(current().blocks).toMatchObject([{ turnId: "1" }, { turnId: "2" }]);
  });

  it("已固化的回合失败原因仅显示一次，流异常仍保留继续操作", async () => {
    const message = "UNAVAILABLE: 通道中断";
    replies.kernel_get_thread = {
      ...page(null),
      turns: [
        {
          id: "failed",
          turnId,
          turnSummary: { turnId, status: "failed", message, failedToolCalls: 0 },
        },
      ],
    };
    await submit();
    emit("turnStarted", { turnId });
    emit("turnFailed", { message });
    channel.onmessage({ packet: "end" });
    await flush();
    expect(current().error).toBeNull();
    expect(current().blocks).toMatchObject([{ type: "turnSummary", message }]);

    await submit();
    emit("turnStarted", { turnId });
    channel.onmessage({
      packet: "streamError",
      payload: { code: 14, codeName: "UNAVAILABLE", message: "通道中断" },
    });
    await flush();
    expect(current()).toMatchObject({ error: message, streamErrorCode: "UNAVAILABLE" });
  });
});

describe("按需加载上下文用量", () => {
  it("短线程自动异步查询，不阻塞 Watch，长线程清除旧值并按需查询", async () => {
    const report = deferred<{ activeContextTokens: number }>();
    replies.kernel_get_context_report = report.promise;
    await openKernelThread(threadId);
    expect(count("kernel_watch_thread")).toBe(1);
    report.resolve({ activeContextTokens: 12 });
    await flush();
    expect(store().contextReports[threadId]?.activeContextTokens).toBe(12);

    replies.kernel_get_thread = page("p", "2");
    await openKernelThread(threadId);
    expect(count("kernel_get_context_report")).toBe(1);
    expect(store().contextReports[threadId]).toBeUndefined();
    replies.kernel_get_context_report = new Error("用量查询失败");
    await expect(refreshKernelContextReport(threadId)).rejects.toThrow("用量查询失败");
    replies.kernel_get_context_report = { activeContextTokens: 345 };
    const request = refreshKernelContextReport(threadId);
    expect(refreshKernelContextReport(threadId)).toBe(request);
    await request;
    expect(store().contextReports[threadId]?.activeContextTokens).toBe(345);
  });

  it("旧请求无法覆盖新回合的用量，删除时放弃在途回执", async () => {
    const report = deferred<{ activeContextTokens: number }>();
    replies.kernel_get_context_report = report.promise;
    await openKernelThread(threadId);
    await submit();
    replies.kernel_get_context_report = { activeContextTokens: 456 };
    await refreshKernelContextReport(threadId);
    report.resolve({ activeContextTokens: 12 });
    await flush();
    expect(store().contextReports[threadId]?.activeContextTokens).toBe(456);
    const removed = refreshKernelContextReport(threadId);
    store().removeThread(threadId);
    await removed;
    expect(store().contextReports[threadId]).toBeUndefined();
  });
});

describe("会话快照与活动流的所有权", () => {
  it("打开时复用正在提交的 Channel，避免空 WatchThread 覆盖草稿", async () => {
    await submit();
    await openKernelThread(threadId);
    emit("turnStarted", { turnId });
    emit("agentMessageDelta", { delta: "内容" });
    expect(count("kernel_watch_thread")).toBe(0);
    expect(current().blocks).toMatchObject([{ text: "问题" }, { text: "内容", streaming: true }]);
  });

  it("旧流收尾快照迟于下轮提交时不会擦掉新消息和用量", async () => {
    const detail = deferred<{ turns: [] }>();
    replies.kernel_get_thread = detail.promise;
    await submit();
    emit("turnStarted", { turnId });
    const old = channel;
    old.onmessage({ packet: "end" });
    await submitKernelTurn({ threadId, text: "新问题" });
    detail.resolve({ turns: [] });
    await flush();
    old.onmessage({ packet: "end" });
    expect(current().running).toBe(true);
    expect(current().blocks.slice(-1)).toMatchObject([{ text: "新问题" }]);
    expect(store().contextReports[threadId]).toBeUndefined();
  });

  it("已删除线程不会被迟到快照或审批回执复活", async () => {
    const detail = deferred<{ turns: [] }>();
    const ack = deferred<boolean>();
    replies.kernel_get_thread = detail.promise;
    replies.kernel_resolve_user_input = ack.promise;
    await submit();
    emit("userInputRequested", approval);
    const resolving = resolveKernelUserInput({
      threadId,
      callId: approval.callId,
      optionId: "option_1",
    });
    channel.onmessage({ packet: "end" });
    store().removeThread(threadId);
    detail.resolve({ turns: [] });
    ack.resolve(true);
    await resolving;
    await flush();
    expect(store().threads[threadId]).toBeUndefined();
    expect(store().contextReports[threadId]).toBeUndefined();
  });

  it("丢帧后只恢复当前待处理请求，避免重复读取历史及抹掉直播增量", async () => {
    const pending = deferred<typeof approval>();
    replies.kernel_get_pending_user_input = pending.promise;
    await submit();
    emit("turnStarted", { turnId });
    emit("eventsDropped", { count: 3 }, 4);
    emit("eventsDropped", { count: 3 }, 4);
    emit("agentMessageDelta", { delta: "增" });
    emit("agentMessageDelta", { delta: "量" });
    pending.resolve(approval);
    await flush();
    expect(count("kernel_get_thread")).toBe(0);
    expect(count("kernel_get_pending_user_input")).toBe(1);
    expect(current().blocks).toContainEqual(
      expect.objectContaining({ text: "增量", streaming: true }),
    );
    expect(current().blocks).toContainEqual(
      expect.objectContaining({ status: "pending", callId: "request" }),
    );
    channel.onmessage({ packet: "end" });
    await flush();
    expect(count("kernel_get_thread")).toBe(1);
    expect(current().needsReload).toBe(false);
  });

  it("取消后同时收到 streamError 和 invoke 拒绝也不显示失败", async () => {
    const failure = new Error("CANCELLED: 已取消");
    replies.kernel_submit_turn = failure;
    const task = submit();
    emit("turnFailed", { cancelled: true });
    channel.onmessage({
      packet: "streamError",
      payload: { code: 1, codeName: "CANCELLED", message: "已取消" },
    });
    await task;
    await flush();
    expect(current()).toMatchObject({ running: false, error: null, streamErrorCode: null });
  });

  it("切回空闲线程保留可恢复错误，打开新活动回合后清理", async () => {
    await submit();
    emit("turnStarted", { turnId });
    channel.onmessage({
      packet: "streamError",
      payload: { code: 14, codeName: "UNAVAILABLE", message: "网络波动" },
    });
    await flush();
    await openKernelThread(threadId);
    channel.onmessage({ packet: "end" });
    expect(current()).toMatchObject({
      error: "UNAVAILABLE: 网络波动",
      streamErrorCode: "UNAVAILABLE",
    });
    await openKernelThread(threadId);
    emit("turnStarted", { turnId });
    expect(current()).toMatchObject({ error: null, streamErrorCode: null });
  });

  it("历史加载与监听启动错误对调用方可见", async () => {
    replies.kernel_get_thread = new Error("无法读取历史");
    await openKernelThread(threadId);
    expect(current().error).toContain("无法读取历史");
    replies.kernel_watch_thread = new Error("无法建立流");
    await openKernelThread(threadId);
    expect(current().error).toContain("无法建立流");
  });
});

describe("回执、重放和人工确认", () => {
  it("待审批快照到达后，在 Watch 回放首帧之前禁止再次提交", async () => {
    replies.kernel_get_pending_user_input = approval;
    await openKernelThread(threadId);
    expect(current().running).toBe(true);
    await submit();
    expect(count("kernel_submit_turn")).toBe(0);
    replies.kernel_get_pending_user_input = null;
    channel.onmessage({ packet: "end" });
    await flush();
    expect(current().running).toBe(false);
  });

  it("重放初始超时不得覆盖剩余时间，回答后卡片归属当前回合", async () => {
    replies.kernel_get_pending_user_input = approval;
    replies.kernel_get_thread_inputs = { turnId, inputs: [] };
    await openKernelThread(threadId);
    emit("turnStarted", { turnId });
    emit("userMessage", { message: "你好" });
    emit("userInputRequested", { ...approval, timeoutMs: 600_000 });
    emit("userInputResolved", { callId: approval.callId, status: "timed_out", automatic: true });
    expect(current().blocks).toMatchObject([
      { type: "user", turnId },
      { type: "userInput", turnId, timeoutMs: 4000, status: "timed_out" },
    ]);
  });

  it("丢帧后查询慢于审批解决时不得恢复旧请求", async () => {
    const pending = deferred<typeof approval>();
    replies.kernel_get_pending_user_input = pending.promise;
    await submit();
    emit("userInputRequested", approval);
    emit("eventsDropped", { count: 1 });
    expect(count("kernel_get_pending_user_input")).toBe(1);
    emit("userInputResolved", { callId: approval.callId, status: "cancelled" });
    pending.resolve(approval);
    await flush();
    expect(count("kernel_resolve_user_input")).toBe(0);
    expect(current().blocks.filter((block) => block.type === "userInput")).toMatchObject([
      { callId: approval.callId, status: "cancelled" },
    ]);
  });

  it("内核审批保持待回答，用户选择后才提交对应选项", async () => {
    replies.kernel_get_pending_user_input = approval;
    replies.kernel_resolve_user_input = true;
    await submit();
    emit("userInputRequested", approval);
    await flush();
    expect(count("kernel_resolve_user_input")).toBe(0);
    expect(current().blocks.slice(-1)).toMatchObject([{ kind: "approval", status: "pending" }]);
    await resolveKernelUserInput({ threadId, callId: approval.callId, optionId: "option_2" });
    expect(invoke).toHaveBeenCalledWith("kernel_resolve_user_input", {
      threadId,
      callId: approval.callId,
      optionId: "option_2",
      text: null,
    });
    expect(current().blocks.slice(-1)).toMatchObject([
      {
        status: "answered",
        selectedOptionId: "option_2",
      },
    ]);
  });

  it("纠偏先入流、后收到 pending 回执时不会重新出现待注入项", async () => {
    const ack = deferred<KernelThreadInput>();
    replies.kernel_steer_turn = ack.promise;
    await submit();
    emit("turnStarted", { turnId });
    const task = steerKernelTurn(threadId, "纠偏");
    const requestId = String(invoke.mock.lastCall?.[1].requestId);
    const origin = { requestId, turnId, kind: "steer" };
    emit("userMessage", { message: "纠偏", origin });
    ack.resolve({ status: "pending", text: "纠偏", origin });
    await task;
    expect(current().pendingSteers).toHaveLength(0);
  });

  it("撤回已领取的纠偏会明确报告失败并移出待处理列表", async () => {
    const origin = { requestId: "req", turnId, kind: "steer" };
    const pending = { status: "pending", text: "纠偏", origin };
    replies.kernel_get_thread_inputs = { turnId, inputs: [pending] };
    replies.kernel_cancel_pending_input = { ...pending, status: "claimed" };
    await openKernelThread(threadId);
    await expect(cancelKernelPendingInput(threadId, "req")).rejects.toThrow("不可撤回");
    expect(current().pendingSteers).toHaveLength(0);
  });
});

describe("内核高危命令免审", () => {
  beforeEach(() => {
    replies.kernel_resolve_user_input = true;
  });

  it("开启后收到 approval 事件自动提交允许执行选项", async () => {
    setKernelAutoApprove(threadId, true);
    await submit();
    emit("userInputRequested", approval);
    await flush();
    expect(invoke).toHaveBeenCalledWith("kernel_resolve_user_input", {
      threadId,
      callId: approval.callId,
      optionId: "option_2",
      text: null,
    });
    expect(count("kernel_resolve_user_input")).toBe(1);
    expect(current().blocks.slice(-1)).toMatchObject([
      { kind: "approval", status: "answered", selectedOptionId: "option_2" },
    ]);
  });

  it("开启瞬间放行已待审批的请求，重复触发与澄清不会重复提交或误放行", async () => {
    const ack = deferred<boolean>();
    replies.kernel_resolve_user_input = ack.promise;
    await submit();
    emit("userInputRequested", approval);
    await flush();
    expect(count("kernel_resolve_user_input")).toBe(0);

    setKernelAutoApprove(threadId, true);
    setKernelAutoApprove(threadId, true);
    emit("userInputRequested", approval);
    ack.resolve(true);
    await flush();
    expect(count("kernel_resolve_user_input")).toBe(1);

    emit("userInputRequested", {
      ...approval,
      callId: "clarify-1",
      kind: "clarification",
    });
    await flush();
    expect(count("kernel_resolve_user_input")).toBe(1);
    expect(current().blocks.slice(-1)).toMatchObject([{ callId: "clarify-1", status: "pending" }]);
  });

  it("非标准选项 id 回退到非拒绝的允许选项", async () => {
    setKernelAutoApprove(threadId, true);
    await submit();
    emit("userInputRequested", {
      ...approval,
      options: [
        { id: "yes", label: "仅允许本次", description: null, recommended: false },
        { id: "no", label: "拒绝", description: null, recommended: false },
      ],
    });
    await flush();
    expect(invoke).toHaveBeenCalledWith(
      "kernel_resolve_user_input",
      expect.objectContaining({ optionId: "yes" }),
    );
  });

  it("内核拒绝受理时不反复重试，删除会话后重置免审开关", async () => {
    replies.kernel_resolve_user_input = false;
    setKernelAutoApprove(threadId, true);
    await submit();
    emit("userInputRequested", approval);
    await flush();
    replies.kernel_get_pending_user_input = approval;
    emit("eventsDropped", { count: 1 });
    await flush();
    expect(count("kernel_resolve_user_input")).toBe(1);
    expect(current().blocks.find((block) => block.type === "userInput")).toMatchObject({
      status: "pending",
    });

    store().removeThread(threadId);
    expect(useAutoApproveStore.getState().enabled[threadId]).toBeUndefined();
  });
});
