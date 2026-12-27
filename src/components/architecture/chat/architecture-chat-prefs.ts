import { loadJson, saveJson } from "../../../lib/local-storage";

const PREFS_KEY = "jkcodingagent.architecture.chat.v1";

interface ArchitectureChatPrefs {
  collapsed: boolean;
  attachScreenshot: boolean;
  attachSnapshot: boolean;
  sessionId: string | null;
}

export function loadArchChatPrefs(): ArchitectureChatPrefs {
  const raw = loadJson<Partial<ArchitectureChatPrefs> | null>(PREFS_KEY, null);
  return {
    collapsed: raw?.collapsed === true,
    attachScreenshot: raw?.attachScreenshot !== false,
    attachSnapshot: raw?.attachSnapshot !== false,
    sessionId: typeof raw?.sessionId === "string" && raw.sessionId ? raw.sessionId : null,
  };
}

export function saveArchChatPrefs(prefs: ArchitectureChatPrefs) {
  saveJson(PREFS_KEY, prefs);
}
