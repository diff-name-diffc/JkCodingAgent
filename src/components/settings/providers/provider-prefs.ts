import { loadJson, saveJson } from "../../../lib/local-storage";
/**
 * 模型库条目 / SSH 服务器的最近测试结果。
 * 这些信息没有对应的存储字段，因此只存 localStorage，属于纯 UI 偏好，换设备不同步。
 * 模型条目的 key 为条目 id（ModelLibraryEntry.id）。
 */

export type ProviderTestRecord = { status: "ok" | "failed"; at: number };

export type ProviderPref = {
  lastTest?: ProviderTestRecord;
};

const PROVIDER_PREFS_KEY = "jkcodingagent.settings.providers.v1";
const SSH_TEST_PREFS_KEY = "jkcodingagent.settings.ssh-tests.v1";

function loadRecord<T>(key: string): Record<string, T> {
  const raw = loadJson<unknown>(key, {});
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, T>) : {};
}

export function loadProviderPrefs(): Record<string, ProviderPref> {
  return loadRecord(PROVIDER_PREFS_KEY);
}

export function patchProviderPref(id: string, patch: Partial<ProviderPref>): void {
  const prefs = loadProviderPrefs();
  prefs[id] = { ...prefs[id], ...patch };
  saveJson(PROVIDER_PREFS_KEY, prefs);
}

export function removeProviderPref(id: string): void {
  const prefs = loadProviderPrefs();
  delete prefs[id];
  saveJson(PROVIDER_PREFS_KEY, prefs);
}

// ── SSH 服务器最近测试记录 ────────────────────────────────────────────────────

export function loadSshTestRecords(): Record<string, ProviderTestRecord> {
  return loadRecord(SSH_TEST_PREFS_KEY);
}

export function recordSshTest(serverId: string, record: ProviderTestRecord): void {
  const records = loadSshTestRecords();
  records[serverId] = record;
  saveJson(SSH_TEST_PREFS_KEY, records);
}
