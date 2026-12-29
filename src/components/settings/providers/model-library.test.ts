import { describe, expect, it } from "vitest";

import {
  bindPurpose,
  conversationModels,
  getPurposeBinding,
  PURPOSE_DEFS,
  findEnabledEntryForConfig,
  removeLibraryEntry,
  removeProvider,
  entryUsageTitles,
  providerUsageTitles,
  patchLibraryEntry,
  patchProvider,
  CATEGORY_DEFS,
  ENTRY_CONTEXT_WINDOW_RANGE,
  ENTRY_MAX_TOKENS_RANGE,
  createEntry,
  createProvider,
  addModelsToProvider,
  missingModelNames,
  modelsForProvider,
  providerCopyText,
} from "./model-library";
import type { ModelLibraryEntry, AhaSettingsV2 } from "../../../types";

const emptySettings = (): AhaSettingsV2 => ({
  shared: {
    visionModelConfigs: [],
    imageModelConfigs: [],
    imageEditModelConfigs: [],
  },
  project: { chatModelConfigs: [], summaryModelConfigs: [], allowedTools: [] },
  chat: { chatModelConfigs: [], allowedTools: [] },
  modelProviders: [],
  modelLibrary: [],
});

const provider = (
  id: string,
  overrides: Partial<AhaSettingsV2["modelProviders"][number]> = {},
) => ({
  ...createProvider("服务商 " + id),
  id,
  url: "https://api.example.com/v1",
  apiKey: "sk-test",
  ...overrides,
});

const modelEntry = (
  id: string,
  model: string,
  category: ModelLibraryEntry["category"] = "text",
  providerId = "p1",
) => ({ ...createEntry(category, providerId), id, model });

describe("模型库容量字段的类目与缺省语义", () => {
  it("仅 text/vision 类目展示容量字段", () => {
    const capacityCategories = CATEGORY_DEFS.filter((def) => def.hasCapacityFields).map(
      (def) => def.category,
    );
    expect(capacityCategories).toEqual(["text", "vision"]);
  });

  it("createEntry 归属服务商且不携带容量字段", () => {
    const entry = createEntry("text", "p1");
    expect(entry.providerId).toBe("p1");
    expect(entry.maxTokens).toBeUndefined();
    expect(entry.contextWindow).toBeUndefined();
  });

  it("容量区间与后端 normalize_capacity 常量一致", () => {
    expect(ENTRY_MAX_TOKENS_RANGE).toEqual({ min: 1024, max: 1_048_576 });
    expect(ENTRY_CONTEXT_WINDOW_RANGE).toEqual({ min: 1024, max: 100_000_000 });
  });
});

describe("多模型服务商与用途绑定", () => {
  it("一个服务商下的多个模型条目独立绑定、共用服务商凭据", () => {
    const small = modelEntry("m1", "gpt-4o-mini");
    const large = modelEntry("m2", "gpt-4o");
    const base = {
      ...emptySettings(),
      modelProviders: [provider("p1")],
      modelLibrary: [small, large],
    };
    const boundSmall = bindPurpose(base, "chatChat", small);
    expect(conversationModels(boundSmall, "chatChat")).toMatchObject({
      ready: true,
      activeEntryId: "m1",
      activeLabel: "gpt-4o-mini",
    });
    const boundLarge = bindPurpose(boundSmall, "chatChat", large);
    const selection = conversationModels(boundLarge, "chatChat");
    expect(selection.activeEntryId).toBe("m2");
    expect(selection.activeLabel).toBe("gpt-4o");
    expect(selection.models).toHaveLength(2);
    expect(selection.groups).toEqual([
      expect.objectContaining({ key: "p1", label: "服务商 p1", models: [small, large] }),
    ]);
    expect(getPurposeBinding(boundLarge, "chatChat")).toMatchObject({
      libraryId: "m2",
      model: "gpt-4o",
    });
  });

  it("批量添加模型时按服务商去重并支持不同分类", () => {
    const p = provider("p1");
    const initial = { ...emptySettings(), modelProviders: [p] };
    const once = addModelsToProvider(initial, p.id, ["a", " b ", "a", ""], "text");
    expect(missingModelNames(modelsForProvider(once.modelLibrary, p.id), ["b", "c", "c"])).toEqual([
      "c",
    ]);
    const twice = addModelsToProvider(once, p.id, ["b", "c"], "vision");
    expect(modelsForProvider(twice.modelLibrary, p.id)).toMatchObject([
      { model: "a", category: "text" },
      { model: "b", category: "text" },
      { model: "c", category: "vision" },
    ]);
  });

  it("画板仅在未绑定时沿用聊天模型，不自动启用其他模型", () => {
    const chat = modelEntry("plain", "text");
    const vision = modelEntry("v", "image-reader", "vision");
    const base = {
      ...emptySettings(),
      modelProviders: [provider("p1")],
      modelLibrary: [vision, chat],
    };
    const settings = bindPurpose(base, "chatChat", chat);
    expect(conversationModels(settings, "vision")).toMatchObject({
      ready: true,
      activeEntryId: chat.id,
      activeLabel: "text · 普通聊天",
    });
    expect(conversationModels(settings, "projectChat").ready).toBe(false);
    const bound = bindPurpose(settings, "vision", vision);
    expect(conversationModels(bound, "vision").activeEntryId).toBe(vision.id);
    expect(conversationModels(removeLibraryEntry(bound, vision.id), "vision").ready).toBe(false);
    expect(
      conversationModels(patchLibraryEntry(bound, vision.id, { enabled: false }), "vision").ready,
    ).toBe(false);
  });

  it("模型或服务商停用后保留引用供提示，不再提供给会话选择", () => {
    const model = modelEntry("one", "same-name");
    const other = modelEntry("two", "other-name");
    const settings = bindPurpose(
      { ...emptySettings(), modelProviders: [provider("p1")], modelLibrary: [model, other] },
      "chatChat",
      model,
    );
    expect(entryUsageTitles(settings, model)).toEqual(["普通聊天"]);
    expect(entryUsageTitles(settings, other)).toEqual([]);
    expect(providerUsageTitles(settings, "p1")).toEqual(["普通聊天"]);
    expect(providerUsageTitles(settings, "other-provider")).toEqual([]);

    const providerDisabled = patchProvider(settings, "p1", { enabled: false });
    const modelDisabled = patchLibraryEntry(settings, model.id, { enabled: false });
    for (const current of [
      providerDisabled,
      modelDisabled,
      removeLibraryEntry(settings, model.id),
      removeProvider(settings, "p1"),
    ]) {
      const binding = getPurposeBinding(current, "chatChat");
      expect(binding?.libraryId).toEqual("one");
      expect(findEnabledEntryForConfig(current, binding)).toBeUndefined();
      expect(conversationModels(current, "chatChat").ready).toBe(false);
      expect(conversationModels(current, "chatChat").models.map((item) => item.id)).not.toContain(
        "one",
      );
    }
    expect(removeProvider(settings, "p1").modelLibrary).toEqual([]);
  });

  it("未填完的路由不接受发送，旧版完整槽位配置仍可使用", () => {
    const model = modelEntry("chat", "text");
    const settings = bindPurpose(
      { ...emptySettings(), modelProviders: [provider("p1")], modelLibrary: [model] },
      "chatChat",
      model,
    );
    const incomplete = [
      patchProvider(settings, "p1", { url: " " }),
      patchProvider(settings, "p1", { apiKey: " " }),
      patchLibraryEntry(settings, "chat", { model: " " }),
    ];
    for (const patched of incomplete) {
      expect(conversationModels(patched, "chatChat").ready).toBe(false);
    }
    settings.chat.chatModelConfigs[0] = {
      url: "https://legacy.example/v1",
      apiKey: "sk-old",
      model: "legacy-model",
      active: true,
    };
    expect(conversationModels(settings, "chatChat")).toMatchObject({
      ready: true,
      activeEntryId: undefined,
      activeLabel: "legacy-model",
    });
  });

  it("绑定 projectChat 不影响 chatChat 的读取，反之亦然", () => {
    const e1 = modelEntry("e1", "proj-model");
    const e2 = modelEntry("e2", "chat-model");
    const base = { ...emptySettings(), modelProviders: [provider("p1")], modelLibrary: [e1, e2] };
    const bound = bindPurpose(base, "projectChat", e1);
    expect(getPurposeBinding(bound, "projectChat")?.model).toBe("proj-model");
    expect(getPurposeBinding(bound, "chatChat")).toBeNull();

    const swapped = bindPurpose(bound, "chatChat", e2);
    expect(getPurposeBinding(swapped, "chatChat")?.model).toBe("chat-model");
    expect(getPurposeBinding(swapped, "projectChat")?.model).toBe("proj-model");
  });

  it.each(PURPOSE_DEFS)("绑定和解除 $title 仅影响该用途", ({ kind }) => {
    const initial = { ...emptySettings(), modelProviders: [provider("p1")] };
    const bound = bindPurpose(initial, kind, modelEntry("one", "model"));
    expect(PURPOSE_DEFS.filter((def) => getPurposeBinding(bound, def.kind))).toEqual([
      expect.objectContaining({ kind }),
    ]);
    expect(bindPurpose(bound, kind, null)).toEqual(initial);
  });
});

describe("providerCopyText", () => {
  it("按 baseUrl、apiKey、去重模型列表逐行拼接并去除首尾空白", () => {
    expect(
      providerCopyText(" https://api.example.com/v1 ", " sk-test ", [
        " qwen-max ",
        "",
        "deepseek-v4",
        "qwen-max",
      ]),
    ).toBe("https://api.example.com/v1\nsk-test\nqwen-max\ndeepseek-v4");
  });

  it("无模型时只输出地址与 Key 两行", () => {
    expect(providerCopyText("https://api.example.com/v1", "sk-test", [])).toBe(
      "https://api.example.com/v1\nsk-test",
    );
  });
});
