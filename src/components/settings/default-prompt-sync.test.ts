import { describe, expect, it } from "vitest";
import { DEFAULT_CHAT_CATEGORY_SYSTEM_PROMPT } from "./use-aha-settings";
import rustConfigRaw from "../../../src-tauri/src/agent/config.rs?raw";

describe("普通聊天默认系统提示词前后端镜像", () => {
  it("与 Rust DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT 逐字一致，且不含已下线工具引用", () => {
    const rustSource = rustConfigRaw;
    const startMarker = 'pub const DEFAULT_PLAIN_CHAT_SYSTEM_PROMPT: &str = r#"';
    const start = rustSource.indexOf(startMarker);
    expect(start).toBeGreaterThanOrEqual(0);
    const bodyStart = start + startMarker.length;
    const end = rustSource.indexOf('"#;', bodyStart);
    const rustPrompt = rustSource.slice(bodyStart, end);

    expect(DEFAULT_CHAT_CATEGORY_SYSTEM_PROMPT).toBe(rustPrompt);
    for (const removed of ["call_sub_agent", "list_sub_agents", "local_zsh", "browser-agent"]) {
      expect(rustPrompt).not.toContain(removed);
    }
  });
});
