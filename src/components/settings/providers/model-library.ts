import type {
  AhaSettingsV2,
  DispatcherModelConfig,
  ModelCategory,
  ModelLibraryEntry,
  ModelProvider,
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

export function categoryDef(category: ModelCategory): ModelCategoryDef {
  return CATEGORY_DEFS.find((def) => def.category === category) ?? CATEGORY_DEFS[0];
}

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

/** 保留已停用或已删除条目的引用，界面能明确提示失效原因。 */
export function getPurposeBinding(settings: AhaSettingsV2, kind: PurposeKind) {
  const entries = configs(settings, kind);
  return entries.find((config) => config.active) ?? entries[0] ?? null;
}

export function bindPurpose(
  settings: AhaSettingsV2,
  kind: PurposeKind,
  target: (Pick<ModelLibraryEntry, "id"> & Partial<Pick<ModelLibraryEntry, "model">>) | null,
): AhaSettingsV2 {
  const next: DispatcherModelConfig[] = target
    ? [
        {
          libraryId: target.id,
          url: "",
          apiKey: "",
          model: target.model ?? "",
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

export function createProvider(name = ""): ModelProvider {
  return { id: crypto.randomUUID(), name, url: "", apiKey: "", enabled: true };
}

export function createEntry(category: ModelCategory, providerId = ""): ModelLibraryEntry {
  return { id: crypto.randomUUID(), providerId, category, model: "", enabled: true };
}

export function providerHost(url: string): string {
  const withoutScheme = url.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  return withoutScheme.split(/[/?#]/, 1)[0]?.trim() ?? "";
}

export function providerLabel(provider: ModelProvider): string {
  return provider.name.trim() || providerHost(provider.url) || "未命名服务商";
}

export function entryLabel(entry: ModelLibraryEntry): string {
  return entry.alias?.trim() || entry.model.trim() || "未命名模型";
}

function providerOf(providers: ModelProvider[], entry: ModelLibraryEntry) {
  return providers.find((provider) => provider.id === entry.providerId);
}

export function entryConnection(
  providers: ModelProvider[],
  entry: ModelLibraryEntry,
): { url: string; apiKey: string; enabled: boolean } {
  const provider = providerOf(providers, entry);
  if (provider) {
    return { url: provider.url, apiKey: provider.apiKey, enabled: provider.enabled };
  }
  return {
    url: entry.providerId ? "" : (entry.url ?? ""),
    apiKey: entry.providerId ? "" : (entry.apiKey ?? ""),
    enabled: true,
  };
}

export function isEntryAvailable(providers: ModelProvider[], entry: ModelLibraryEntry): boolean {
  return entry.enabled && entryConnection(providers, entry).enabled;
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

export function modelsForProvider(library: ModelLibraryEntry[], providerId: string) {
  return library.filter((entry) => entry.providerId === providerId);
}

export function providerCopyText(url: string, apiKey: string, models: string[]): string {
  const uniqueModels = Array.from(new Set(models.map((model) => model.trim()).filter(Boolean)));
  return [url.trim(), apiKey.trim(), ...uniqueModels].join("\n");
}

export function enabledModelsForCategory(settings: AhaSettingsV2, category: ModelCategory) {
  const providers = settings.modelProviders ?? [];
  return entriesForCategory(settings.modelLibrary, category, { enabledOnly: true }).filter(
    (entry) => entry.model.trim() && isEntryAvailable(providers, entry),
  );
}

export function findEnabledEntryForConfig(
  settings: Pick<AhaSettingsV2, "modelLibrary" | "modelProviders">,
  config: DispatcherModelConfig | null,
) {
  const id = config?.libraryId?.trim();
  if (!id) return undefined;
  const entry = settings.modelLibrary.find((item) => item.enabled && item.id === id);
  if (!entry) return undefined;
  return isEntryAvailable(settings.modelProviders ?? [], entry) ? entry : undefined;
}

export type ConversationPurpose = "chatChat" | "projectChat" | "vision";

export interface ConversationModelGroup {
  key: string;
  label: string;
  models: ModelLibraryEntry[];
}

/** 与宿主路由一致。只有未绑定视觉用途的画板才沿用聊天模型，停用的绑定须显式修复。 */
export function conversationModels(settings: AhaSettingsV2 | null, purpose: ConversationPurpose) {
  const providers = settings?.modelProviders ?? [];
  const library = settings?.modelLibrary ?? [];
  const category = purpose === "vision" ? "vision" : "text";
  const models = settings
    ? enabledModelsForCategory(settings, category)
    : library.filter((entry) => entry.category === category && entry.enabled);
  const binding = settings && getPurposeBinding(settings, purpose);
  const fromChat = purpose === "vision" && !binding;
  const target = fromChat && settings ? getPurposeBinding(settings, "chatChat") : binding;
  const candidateModels = fromChat ? library.filter((entry) => entry.category === "text") : models;
  const entry = findEnabledEntryForConfig(
    { modelLibrary: candidateModels, modelProviders: providers },
    target ?? null,
  );
  // 兼容旧配置中未引用 libraryId 的完整槽位配置，由宿主按用途读取。
  const legacyActive = target && !target.libraryId ? target : undefined;
  const connection = entry ? entryConnection(providers, entry) : legacyActive;
  const connectionEnabled = connection
    ? "enabled" in connection
      ? connection.enabled
      : true
    : false;
  const ready = Boolean(
    connectionEnabled &&
    connection?.url.trim() &&
    connection.apiKey.trim() &&
    (entry ?? legacyActive)?.model.trim(),
  );
  const label = entry ? entryLabel(entry) : legacyActive?.model.trim();
  const groups: ConversationModelGroup[] = [];
  for (const provider of providers) {
    const groupModels = models.filter((item) => item.providerId === provider.id);
    if (groupModels.length) {
      groups.push({ key: provider.id, label: providerLabel(provider), models: groupModels });
    }
  }
  const ungrouped = models.filter((item) => !providerOf(providers, item));
  if (ungrouped.length) groups.push({ key: "__other__", label: "其他模型", models: ungrouped });
  return {
    models,
    groups,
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

export function providerUsageTitles(settings: AhaSettingsV2, providerId: string) {
  return PURPOSE_DEFS.filter((def) => {
    const libraryId = getPurposeBinding(settings, def.kind)?.libraryId;
    return (
      libraryId &&
      settings.modelLibrary.some(
        (entry) => entry.id === libraryId && entry.providerId === providerId,
      )
    );
  }).map((def) => def.title);
}

export function patchProvider(
  settings: AhaSettingsV2,
  id: string,
  patch: Partial<Omit<ModelProvider, "id">>,
): AhaSettingsV2 {
  return {
    ...settings,
    modelProviders: (settings.modelProviders ?? []).map((provider) =>
      provider.id === id ? { ...provider, ...patch } : provider,
    ),
  };
}

/** 移除服务商时一并移除其下模型条目；用途槽位保留悬空引用以便提示重新选择。 */
export function removeProvider(settings: AhaSettingsV2, id: string): AhaSettingsV2 {
  return {
    ...settings,
    modelProviders: (settings.modelProviders ?? []).filter((provider) => provider.id !== id),
    modelLibrary: settings.modelLibrary.filter((entry) => entry.providerId !== id),
  };
}

export function missingModelNames(
  existing: ModelLibraryEntry[],
  candidates: readonly string[],
): string[] {
  const seen = new Set(existing.map((entry) => entry.model.trim()).filter(Boolean));
  const result: string[] = [];
  for (const raw of candidates) {
    const name = raw.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    result.push(name);
  }
  return result;
}

export function addModelsToProvider(
  settings: AhaSettingsV2,
  providerId: string,
  names: readonly string[],
  category: ModelCategory,
): AhaSettingsV2 {
  const unique = missingModelNames(modelsForProvider(settings.modelLibrary, providerId), names);
  const additions = unique.map((model) => ({ ...createEntry(category, providerId), model }));
  return { ...settings, modelLibrary: [...settings.modelLibrary, ...additions] };
}

export function patchLibraryEntry(
  settings: AhaSettingsV2,
  id: string,
  patch: Partial<Omit<ModelLibraryEntry, "id" | "providerId">>,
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
