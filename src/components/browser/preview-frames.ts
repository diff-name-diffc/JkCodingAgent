import type { BrowserFrameEvent } from "../../types";

const DEFAULT_MAX_ENTRIES = 24;
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;

function validPreviewFrame(frame: BrowserFrameEvent): boolean {
  return (
    typeof frame.sessionId === "string" &&
    frame.sessionId.length > 0 &&
    typeof frame.streamId === "string" &&
    frame.streamId.length > 0 &&
    Number.isSafeInteger(frame.sequence) &&
    frame.sequence > 0 &&
    Number.isSafeInteger(frame.capturedAt) &&
    frame.capturedAt > 0 &&
    Number.isInteger(frame.width) &&
    frame.width > 0 &&
    Number.isInteger(frame.height) &&
    frame.height > 0 &&
    typeof frame.data === "string" &&
    frame.data.startsWith("data:image/jpeg;base64,")
  );
}

/** 每个会话只保留最近一帧供重开面板恢复，不进入聊天状态或持久化存储。 */
export class PreviewFrames {
  private entries = new Map<string, BrowserFrameEvent>();

  constructor(
    private readonly limit = DEFAULT_MAX_ENTRIES,
    private readonly maxBytes = DEFAULT_MAX_BYTES,
  ) {}

  get(sessionId: string): BrowserFrameEvent | null {
    return this.entries.get(sessionId) ?? null;
  }

  receive(frame: BrowserFrameEvent): void {
    if (!validPreviewFrame(frame) || frame.data.length * 2 > this.maxBytes) return;
    const last = this.entries.get(frame.sessionId);
    if (last) {
      if (frame.streamId === last.streamId && frame.sequence <= last.sequence) return;
      if (frame.streamId !== last.streamId && frame.capturedAt <= last.capturedAt) return;
    }
    this.entries.delete(frame.sessionId);
    this.entries.set(frame.sessionId, frame);
    this.trim();
  }

  private trim(): void {
    const bytes = () => {
      let total = 0;
      for (const frame of this.entries.values()) total += frame.data.length * 2;
      return total;
    };
    while (this.entries.size > this.limit || bytes() > this.maxBytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
