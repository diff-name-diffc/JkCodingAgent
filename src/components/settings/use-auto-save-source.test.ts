import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOSAVE_DELAY_MS, createAutoSaveQueue } from "./use-auto-save-source";

vi.mock("../Toast", () => ({ toast: { error: vi.fn() } }));

function setup() {
  let value = "";
  let resolve!: (saved: string) => void;
  const first = new Promise<string>((done) => {
    resolve = done;
  });
  const save = vi.fn(async (next: string) => next.toUpperCase()).mockReturnValueOnce(first);
  const onSaved = vi.fn();
  const queue = createAutoSaveQueue({ read: () => value, save, onSaved, onStatus: vi.fn() });
  function edit(next: string) {
    value = next;
    queue.scheduleSave(next);
  }
  return { queue, edit, save, onSaved, resolve };
}

describe("MCP / SSH 自动保存队列", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("在途编辑跨过 debounce 仍会补存最新值，关闭与刷新只等待同一条保存链", async () => {
    const { queue, edit, save, resolve, onSaved } = setup();
    edit("a");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    edit("b");
    edit("c");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 2);
    expect(save).toHaveBeenCalledTimes(1);
    const closing = queue.flush();
    expect(queue.flush()).toBe(closing);
    expect(queue.getStatus()).toMatchObject({ dirty: true, saving: true });
    resolve("A");
    expect(await closing).toBe(true);
    expect(save.mock.calls).toEqual([["a"], ["c"]]);
    expect(onSaved.mock.calls).toEqual([["C"]]);
    expect(queue.getStatus()).toMatchObject({ dirty: false, saving: false, error: null });
    expect(await queue.flush()).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("无效 JSON 会阻止旧响应回填和关闭，主动放弃后清除脏状态", async () => {
    const { queue, edit, save, resolve, onSaved } = setup();
    edit("a");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    queue.cancelPending();
    const closing = queue.flush();
    resolve("A");
    expect(await closing).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
    expect(await queue.flush()).toBe(false);
    queue.discardPending();
    expect(await queue.flush()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("无效内容取消旧排队，修正后只保存新版本并支持失败重试", async () => {
    const { queue, edit, save, onSaved } = setup();
    save.mockReset().mockRejectedValueOnce(new Error("无效配置")).mockResolvedValue("B");
    edit("a");
    queue.cancelPending();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(save).not.toHaveBeenCalled();
    edit("b");
    expect(await queue.flush()).toBe(false);
    expect(queue.getStatus()).toMatchObject({
      dirty: true,
      saving: false,
      error: { fieldId: "b" },
    });
    expect(await queue.flush()).toBe(true);
    expect(onSaved.mock.calls).toEqual([["B"]]);
    expect(save.mock.calls).toEqual([["b"], ["b"]]);
  });
});
