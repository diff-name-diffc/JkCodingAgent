import { describe, expect, it } from "vitest";
import type { BrowserFrameEvent } from "../../types";
import { PreviewFrames } from "./preview-frames";

function frame(overrides: Partial<BrowserFrameEvent> = {}): BrowserFrameEvent {
  return {
    sessionId: "session-a",
    streamId: "stream-a",
    sequence: 1,
    capturedAt: 1000,
    url: "https://example.test/",
    data: "data:image/jpeg;base64,fixture",
    width: 1280,
    height: 800,
    ...overrides,
  };
}

describe("PreviewFrames", () => {
  it("按会话隔离缓存并拒绝乱序帧与旧进程迟到帧", () => {
    const cache = new PreviewFrames();
    const first = frame({ sequence: 4 });
    const other = frame({ sessionId: "session-b" });
    cache.receive(first);
    cache.receive(other);
    cache.receive(frame({ sequence: 3, capturedAt: 2000 }));
    cache.receive(frame({ sequence: 4, capturedAt: 2000 }));
    expect(cache.get("session-a")).toBe(first);
    expect(cache.get("session-b")).toBe(other);

    const restarted = frame({ streamId: "stream-b", sequence: 1, capturedAt: 3000 });
    cache.receive(restarted);
    cache.receive(frame({ streamId: "stream-a", sequence: 100, capturedAt: 2500 }));
    expect(cache.get("session-a")).toBe(restarted);
  });

  it("淘汰超限条目与超出字节预算的帧，并拒绝畸形帧", () => {
    const cache = new PreviewFrames(2);
    cache.receive(frame());
    cache.receive(frame({ sessionId: "session-b" }));
    cache.receive(frame({ sessionId: "session-c" }));
    expect(cache.get("session-a")).toBeNull();
    expect(cache.get("session-c")).not.toBeNull();

    const single = new PreviewFrames(24, frame().data.length * 2);
    single.receive(frame({ data: "data:image/jpeg;base64,oversized-payload" }));
    expect(single.get("session-a")).toBeNull();

    for (const invalid of [
      { streamId: "" },
      { sequence: 0 },
      { sequence: 1.5 },
      { capturedAt: -1 },
      { width: 0 },
      { height: 1.2 },
      { data: "data:image/png;base64,fixture" },
    ]) {
      const value = frame(invalid);
      single.receive(value);
      expect(single.get("session-a")).toBeNull();
    }
  });
});
