import type {
  AhaSettingsV2,
  DispatcherModelConfig,
  ModelCategory,
  ModelLibraryEntry,
} from "../../../types";

export const ENTRY_MAX_TOKENS_RANGE = { min: 1024, max: 1_048_576 };
export const ENTRY_CONTEXT_WINDOW_RANGE = { min: 1024, max: 100_000_000 };

export const CATEGORY_DEFS = [
  { category: "text", label: "对话", testKind: "chat", hasCapacityFields: true },
  { category: "vision", label: "视觉", testKind: "vision", hasCapacityFields: true },
  { category: "image", label: "图片生成", testKind: "image", hasCapacityFields: false },
  { category: "imageEdit", label: "图片编辑", testKind: "imageEdit", hasCapacityFields: false },
] as const satisfies readonly {
  category: ModelCategory;
  label: string;
  testKind: string;
  hasCapacityFields: boolean;
}[];
export type ModelCategoryDef = (typeof CATEGORY_DEFS)[number];

export const PURPOSE_DEFS = [
  {
    kind: "chatChat",
    category: "text",
    title: "普通聊天",
    description: "分类会话默认使用的模型。",
  },
  {
    kind: "projectChat",
    category: "text",
    title: "项目会话",
    description: "用于项目对话和 Git 提交信息。",
  },
  {
    kind: "projectSummary",
    category: "text",
    title: "Python 运行解释",
    description: "解释代码块的运行结果。",
  },
  {
    kind: "vision",
    category: "vision",
    title: "架构助手",
    description: "结合画板截图分析架构。未绑定时使用聊天模型。",
  },
  {
    kind: "image",
    category: "image",
    title: "图片生成",
    description: "供 generate_image 工具调用。",
  },
  {
    kind: "imageEdit",
    category: "imageEdit",
    title: "图片编辑",
    description: "供 edit_image 调用。未绑定时沿用图片生成模型。",
  },
] as const;
export type PurposeDef = (typeof PURPOSE_DEFS)[number];
type PurposeKind = PurposeDef["kind"];

const SHARED_FIELDS = {
  vision: "visionModelConfigs",
  image: "imageModelConfigs",
  imageEdit: "imageEditModelConfigs",
} as const;

function configs(settings: AhaSettingsV2, kind: PurposeKind) {
  switch (kind) {
    case "chatChat":
      return settings.chat.chatModelConfigs;
    case "projectChat":
      return settings.project.chatModelConfigs;
    case "projectSummary":
      return settings.project.summaryModelConfigs;
    default:
      return settings.shared[SHARED_FIELDS[kind]];
  }
}

/** 保留已停用条目的引用，界面能明确提示失效原因。 */
export function getPurposeBinding(settings: AhaSettingsV2, kind: PurposeKind) {
  const entries = configs(settings, kind);
  return entries.find((config) => config.active) ?? entries[0] ?? null;
}

export function bindPurpose(
  settings: AhaSettingsV2,
  kind: PurposeKind,
  target: Pick<ModelLibraryEntry, "id" | "url" | "apiKey" | "model"> | null,
): AhaSettingsV2 {
  const next: DispatcherModelConfig[] = target
    ? [
        {
          libraryId: target.id,
          url: target.url,
          apiKey: target.apiKey,
          model: target.model,
          active: true,
        },
      ]
    : [];
  switch (kind) {
    case "chatChat":
      return { ...settings, chat: { ...settings.chat, chatModelConfigs: next } };
    case "projectChat":
      return { ...settings, project: { ...settings.project, chatModelConfigs: next } };
    case "projectSummary":
      return { ...settings, project: { ...settings.project, summaryModelConfigs: next } };
    default:
      return { ...settings, shared: { ...settings.shared, [SHARED_FIELDS[kind]]: next } };
  }
}

export function createEntry(category: ModelCategory): ModelLibraryEntry {
  return { id: crypto.randomUUID(), category, url: "", apiKey: "", model: "", enabled: true };
}

export function entryLabel(entry: ModelLibraryEntry): string {
  return entry.alias?.trim() || entry.model.trim() || "未命名模型";
}

export function entriesForCategory(
  library: ModelLibraryEntry[],
  category: ModelCategory,
  options?: { enabledOnly?: boolean },
) {
  return library.filter(
    (entry) => entry.category === category && (!options?.enabledOnly || entry.enabled),
  );
}

export function findEnabledEntryForConfig(
  library: ModelLibraryEntry[],
  config: DispatcherModelConfig | null,
) {
  const id = config?.libraryId?.trim();
  return id ? library.find((entry) => entry.enabled && entry.id === id) : undefined;
}

export type ConversationPurpose = "chatChat" | "projectChat" | "vision";

/** 与宿主路由一致。只有未绑定视觉用途的画板才沿用聊天模型，停用的绑定须显式修复。 */
export function conversationModels(settings: AhaSettingsV2 | null, purpose: ConversationPurpose) {
  const library = settings?.modelLibrary ?? [];
  const category = purpose === "vision" ? "vision" : "text";
  const models = entriesForCategory(library, category, { enabledOnly: true });
  const binding = settings && getPurposeBinding(settings, purpose);
  const fromChat = purpose === "vision" && !binding;
  const target = fromChat && settings ? getPurposeBinding(settings, "chatChat") : binding;
  const entry = findEnabledEntryForConfig(
    fromChat ? library.filter((e) => e.category === "text") : models,
    target,
  );
  // 兼容旧库中未引用 libraryId 的完整配置，由宿主按用途读取。
  const active = target?.libraryId ? entry : target;
  const ready = !!(active?.url.trim() && active.apiKey.trim() && active.model.trim());
  const label = entry ? entryLabel(entry) : active?.model.trim();
  return {
    models,
    activeEntryId: entry?.id,
    activeLabel: label && fromChat ? `${label} · 普通聊天` : label,
    ready,
    category,
  } as const;
}

export function entryUsageTitles(settings: AhaSettingsV2, entry: ModelLibraryEntry) {
  return PURPOSE_DEFS.filter(
    (def) => getPurposeBinding(settings, def.kind)?.libraryId === entry.id,
  ).map((def) => def.title);
}

export function patchLibraryEntry(
  settings: AhaSettingsV2,
  id: string,
  patch: Partial<Omit<ModelLibraryEntry, "id" | "category">>,
): AhaSettingsV2 {
  return {
    ...settings,
    modelLibrary: settings.modelLibrary.map((item) =>
      item.id === id ? { ...item, ...patch } : item,
    ),
  };
}

export function removeLibraryEntry(settings: AhaSettingsV2, id: string) {
  return { ...settings, modelLibrary: settings.modelLibrary.filter((item) => item.id !== id) };
}
