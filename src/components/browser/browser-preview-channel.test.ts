import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserFrameEvent } from "../../types";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));

const callbacks = new Map<string, (event: { payload: unknown }) => void>();
const unlisten = vi.fn();
let cleanup: Array<() => void> = [];

function frame(overrides: Partial<BrowserFrameEvent> = {}): BrowserFrameEvent {
  return {
    sessionId: "session-a",
    streamId: "stream-a",
    sequence: 1,
    capturedAt: 1_728_728_000_000,
    url: "https://example.com",
    data: "data:image/jpeg;base64,AA",
    width: 1280,
    height: 800,
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  callbacks.clear();
  unlisten.mockClear();
  mocks.invoke.mockReset().mockResolvedValue(undefined);
  mocks.listen.mockReset().mockImplementation((name, callback) => {
    callbacks.set(name, callback);
    return Promise.resolve(unlisten);
  });
});

afterEach(async () => {
  cleanup.forEach((stop) => stop());
  cleanup = [];
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
});

describe("共享浏览器预览事件通道", () => {
  it("多个订阅者共享一路监听、独立租约并在最后卸载时释放监听", async () => {
    const { observeBrowserPreview } = await import("./browser-preview-channel");
    const onFrame = vi.fn();
    const observe = () => {
      cleanup.push(
        observeBrowserPreview({
          sessionId: "session-a",
          onFrame,
          onError: vi.fn(),
        }),
      );
    };
    observe();
    observe();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.listen.mock.calls.map(([name]) => name)).toEqual([
      "browser-frame",
      "browser-preview-error",
    ]);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
    const ids = mocks.invoke.mock.calls.map(([, args]) => args.observerId);
    expect(new Set(ids).size).toBe(2);
    expect(mocks.invoke.mock.calls[0][1]).not.toHaveProperty("toolCallId");

    callbacks.get("browser-frame")!({ payload: frame() });
    expect(onFrame).toHaveBeenCalledTimes(2);

    cleanup.splice(0, 1)[0]!();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(unlisten).not.toHaveBeenCalled();
    cleanup.forEach((stop) => stop());
    cleanup = [];
    expect(unlisten).toHaveBeenCalledTimes(2);
    expect(mocks.invoke).toHaveBeenLastCalledWith(
      "browser_preview_set",
      expect.objectContaining({ observerId: ids[1], visible: false }),
    );
  });

  it("连接就绪前或卸载后完成的监听不注册租约，连接失败明确报错", async () => {
    const resolve: Array<(stop: () => void) => void> = [];
    mocks.listen.mockImplementation(() => new Promise<() => void>((done) => resolve.push(done)));
    const { observeBrowserPreview } = await import("./browser-preview-channel");
    const stop = observeBrowserPreview({
      sessionId: "session-a",
      onFrame: vi.fn(),
      onError: vi.fn(),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.invoke).not.toHaveBeenCalled();
    stop();
    resolve.forEach((done) => done(unlisten));
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(unlisten).toHaveBeenCalledTimes(2);

    vi.resetModules();
    const onError = vi.fn();
    mocks.listen.mockRejectedValue(new Error("webview已关闭"));
    const failedStop = (await import("./browser-preview-channel")).observeBrowserPreview({
      sessionId: "session-a",
      onFrame: vi.fn(),
      onError,
    });
    cleanup.push(failedStop);
    await vi.advanceTimersByTimeAsync(10);
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("webview已关闭"));
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("帧与错误只按会话分发给匹配的订阅者", async () => {
    const { observeBrowserPreview, getBrowserPreviewFrame } =
      await import("./browser-preview-channel");
    const a = { sessionId: "session-a", onFrame: vi.fn(), onError: vi.fn() };
    const b = { sessionId: "session-b", onFrame: vi.fn(), onError: vi.fn() };
    cleanup.push(observeBrowserPreview(a), observeBrowserPreview(b));
    await vi.advanceTimersByTimeAsync(0);

    const first = frame();
    callbacks.get("browser-frame")!({ payload: first });
    expect(a.onFrame).toHaveBeenCalledExactlyOnceWith(first);
    expect(b.onFrame).not.toHaveBeenCalled();
    expect(getBrowserPreviewFrame("session-a")).toBe(first);

    callbacks.get("browser-preview-error")!({
      payload: { sessionId: "session-b", streamId: "stream-a", message: "截图超时" },
    });
    expect(a.onError).toHaveBeenLastCalledWith(null);
    expect(b.onError.mock.calls.filter(([message]) => message !== null)).toEqual([["截图超时"]]);
  });
});
