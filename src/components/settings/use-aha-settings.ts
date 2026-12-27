import { createContext, useContext, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AhaSettingsV2, ChatCategoryAgentConfig } from "../../types";
import { queryClient } from "../../lib/query-client";
import { toast } from "../Toast";
import { createAutoSaveQueue } from "./use-auto-save-source";
import defaultChatPrompt from "../../../config/default-chat-system-prompt.txt?raw";

export const CHAT_MODELS_QUERY_KEY = ["chat", "models"] as const;

export type SaveError = { fieldId?: string; message: string } | null;

export type AhaSettingsStore = {
  settings: AhaSettingsV2 | null;
  loading: boolean;
  retryLoad: () => Promise<void>;
  /** 有未保存的改动，包括 debounce、在途请求及失败待重试。 */
  dirty: boolean;
  saving: boolean;
  saveError: SaveError;
  chatCategoryConfigs: ChatCategoryAgentConfig[];
  activeChatCategoryId: string | null;
  setActiveChatCategoryId: (id: string | null) => void;
  /** 更新业务状态并调度自动保存；fieldId 用于保存失败时在对应字段下方内联报错。 */
  updateSettings: (updater: (prev: AhaSettingsV2) => AhaSettingsV2, fieldId?: string) => void;
  updateChatCategoryConfigs: (
    updater: (prev: ChatCategoryAgentConfig[]) => ChatCategoryAgentConfig[],
  ) => void;
  reloadChatCategoryConfigs: () => Promise<void>;
  /** 立即保存（关闭弹窗前调用）；返回是否成功。 */
  flush: () => Promise<boolean>;
};

const AhaSettingsContext = createContext<AhaSettingsStore | null>(null);

export function useAhaSettings(): AhaSettingsStore {
  const store = useContext(AhaSettingsContext);
  if (!store) throw new Error("useAhaSettings 必须在 AhaSettingsProvider 内使用");
  return store;
}

export const AhaSettingsProvider = AhaSettingsContext.Provider;

export const DEFAULT_CHAT_CATEGORY_SYSTEM_PROMPT = defaultChatPrompt;

// ── 模块级单例状态 ────────────────────────────────────────────────────────────
// 设置弹窗可随多个 keep-alive 项目页同时挂载、也会随项目关闭被连带卸载，
// 因此状态与保存管线放模块级：
// 弹窗卸载不中断 debounce/保存，多个弹窗实例共享同一份状态、编辑互相同步。

let settings: AhaSettingsV2 | null = null;
let chatCategoryConfigs: ChatCategoryAgentConfig[] = [];
let activeChatCategoryId: string | null = null;
let loading = true;
let loadTask: Promise<void> | null = null;
let categoryLoad = 0;
const editedCategories = new Set<string>();

// 全局设置和分类分别保存，切换主题或模型不应重写无关分类的工具和目录。
const settingsQueue = createAutoSaveQueue<AhaSettingsV2>({
  read: () => {
    if (!settings) throw new Error("设置尚未加载");
    return settings;
  },
  save: (value) => invoke<AhaSettingsV2>("aha_save_settings_v2", { settings: value }),
  onSaved: (value) => {
    settings = value;
    void queryClient.invalidateQueries({ queryKey: CHAT_MODELS_QUERY_KEY });
  },
  onStatus: notify,
});

const categoryQueue = createAutoSaveQueue<ChatCategoryAgentConfig[]>({
  read: () => chatCategoryConfigs.filter((config) => editedCategories.has(config.categoryId)),
  save: (configs) =>
    invoke<ChatCategoryAgentConfig[]>("aha_save_chat_category_agent_configs", { configs }),
  onSaved: (configs) => {
    editedCategories.clear();
    replaceCategories(configs);
  },
  onStatus: notify,
});

type Subscriber = () => void;
const subscribers = new Set<Subscriber>();

/** 对外快照：数据变更时重建，函数引用稳定，供 useSyncExternalStore 比较。 */
let snapshot: AhaSettingsStore = buildSnapshot();

function buildSnapshot(): AhaSettingsStore {
  const global = settingsQueue.getStatus();
  const categories = categoryQueue.getStatus();
  return {
    settings,
    loading,
    retryLoad: ensureLoaded,
    dirty: global.dirty || categories.dirty || global.saving || categories.saving,
    saving: global.saving || categories.saving,
    saveError: global.error ?? categories.error,
    chatCategoryConfigs,
    activeChatCategoryId,
    setActiveChatCategoryId: setActiveChatCategoryIdAction,
    updateSettings,
    updateChatCategoryConfigs,
    reloadChatCategoryConfigs,
    flush,
  };
}

function notify(): void {
  snapshot = buildSnapshot();
  for (const subscriber of subscribers) subscriber();
}

function replaceCategories(configs: ChatCategoryAgentConfig[]): void {
  chatCategoryConfigs = configs;
  if (!configs.some((c) => c.categoryId === activeChatCategoryId)) {
    activeChatCategoryId = configs[0]?.categoryId ?? null;
  }
}

function ensureLoaded(): Promise<void> {
  if (settings) return Promise.resolve();
  if (loadTask) return loadTask;
  loading = true;
  loadTask = Promise.all([
    invoke<AhaSettingsV2>("aha_get_settings_v2"),
    invoke<ChatCategoryAgentConfig[]>("aha_get_chat_category_agent_configs"),
  ])
    .then(([loaded, categoryConfigs]) => {
      settings = loaded;
      replaceCategories(categoryConfigs);
    })
    .catch((error) => {
      toast.error(`设置加载失败：${String(error)}`);
    })
    .finally(() => {
      loading = false;
      loadTask = null;
      notify();
    });
  notify();
  return loadTask;
}

function subscribe(subscriber: Subscriber): () => void {
  subscribers.add(subscriber);
  void ensureLoaded();
  return () => {
    subscribers.delete(subscriber);
  };
}

function getSnapshot(): AhaSettingsStore {
  return snapshot;
}

function updateSettings(updater: (prev: AhaSettingsV2) => AhaSettingsV2, fieldId?: string): void {
  if (!settings) {
    toast.error("设置尚未加载完成，请稍后再试");
    return;
  }
  settings = updater(settings);
  settingsQueue.scheduleSave(fieldId);
}

/** 非设置页的即时编辑（如会话工具栏切换模型）也必须基于单例最新值写入。 */
export async function saveAhaSettingsUpdate(
  updater: (prev: AhaSettingsV2) => AhaSettingsV2,
): Promise<AhaSettingsV2> {
  await ensureLoaded();
  if (!settings) throw new Error("无法加载设置");
  updateSettings(updater);
  if (!(await settingsQueue.flush())) {
    throw new Error(settingsQueue.getStatus().error?.message ?? "保存设置失败");
  }
  return settings;
}

function updateChatCategoryConfigs(
  updater: (prev: ChatCategoryAgentConfig[]) => ChatCategoryAgentConfig[],
): void {
  if (!settings) {
    toast.error("分类设置尚未加载完成，请稍后再试");
    return;
  }
  const next = updater(chatCategoryConfigs);
  for (const [index, config] of next.entries()) {
    if (config !== chatCategoryConfigs[index]) editedCategories.add(config.categoryId);
  }
  if (!editedCategories.size) return;
  chatCategoryConfigs = next;
  categoryQueue.scheduleSave();
}

function setActiveChatCategoryIdAction(id: string | null): void {
  activeChatCategoryId = id;
  notify();
}

async function reloadChatCategoryConfigs(): Promise<void> {
  const request = ++categoryLoad;
  if (!(await categoryQueue.flush()) || request !== categoryLoad || categoryQueue.getStatus().dirty)
    return;
  const revision = categoryQueue.getRevision();
  const configs = await invoke<ChatCategoryAgentConfig[]>("aha_get_chat_category_agent_configs");
  if (request !== categoryLoad || revision !== categoryQueue.getRevision()) return;
  replaceCategories(configs);
  notify();
}

/** 分类增删改已提交，刷新失败单独报错，避免误导用户重复创建分类。 */
export async function refreshCachedChatCategories(deletedId?: string): Promise<void> {
  if (loadTask) await loadTask;
  if (!settings) return;
  if (deletedId && editedCategories.delete(deletedId)) {
    // 已删除的分类不能再写入，否则整批配置都会因缺少目标行而一直保存失败。
    replaceCategories(chatCategoryConfigs.filter((config) => config.categoryId !== deletedId));
    if (editedCategories.size) categoryQueue.scheduleSave();
    else categoryQueue.discardPending();
  }
  try {
    await reloadChatCategoryConfigs();
  } catch (error) {
    toast.error(`刷新分类设置失败：${String(error)}`);
  }
}

async function flush(): Promise<boolean> {
  while (snapshot.dirty) {
    const results = await Promise.all([settingsQueue.flush(), categoryQueue.flush()]);
    if (!results.every(Boolean)) return false;
  }
  return true;
}

/**
 * 订阅模块级单例 Aha 设置 store（失焦/变更自动保存管线，替代旧的全局手动保存按钮）。
 * 首个订阅者挂载时惰性加载一次；之后所有弹窗实例共享同一份状态。
 */
export function useAhaSettingsStore(): AhaSettingsStore {
  return useSyncExternalStore(subscribe, getSnapshot);
}
