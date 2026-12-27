import { describe, expect, it } from "vitest";

import {
  bindPurpose,
  conversationModels,
  getPurposeBinding,
  PURPOSE_DEFS,
  findEnabledEntryForConfig,
  removeLibraryEntry,
  entryUsageTitles,
  patchLibraryEntry,
  CATEGORY_DEFS,
  ENTRY_CONTEXT_WINDOW_RANGE,
  ENTRY_MAX_TOKENS_RANGE,
  createEntry,
} from "./model-library";
import type { AhaSettingsV2 } from "../../../types";

describe("模型库容量字段的类目与缺省语义", () => {
  it("仅 text/vision 类目展示容量字段", () => {
    const capacityCategories = CATEGORY_DEFS.filter((def) => def.hasCapacityFields).map(
      (def) => def.category,
    );
    expect(capacityCategories).toEqual(["text", "vision"]);
  });

  it("createEntry 不携带容量字段（undefined = 后端缺省：省略 max_tokens / 窗口默认 1M）", () => {
    const entry = createEntry("text");
    expect(entry.maxTokens).toBeUndefined();
    expect(entry.contextWindow).toBeUndefined();
  });

  it("容量区间与后端 normalize_capacity 常量一致", () => {
    expect(ENTRY_MAX_TOKENS_RANGE).toEqual({ min: 1024, max: 1_048_576 });
    expect(ENTRY_CONTEXT_WINDOW_RANGE).toEqual({ min: 1024, max: 100_000_000 });
  });
});

describe("bindPurpose：聊天与项目是独立槽位", () => {
  const emptySettings = (): AhaSettingsV2 => ({
    shared: {
      visionModelConfigs: [],
      imageModelConfigs: [],
      imageEditModelConfigs: [],
    },
    project: { chatModelConfigs: [], summaryModelConfigs: [], allowedTools: [] },
    chat: { chatModelConfigs: [], allowedTools: [] },
    modelLibrary: [],
  });

  const entry = (id: string, model: string) => ({
    id,
    url: "https://api.example.com/v1",
    apiKey: "sk-test",
    model,
  });

  it("画板仅在未绑定时沿用聊天模型，不自动启用其他模型", () => {
    const chat = { ...entry("plain", "text"), category: "text", enabled: true } as const;
    const vision = { ...entry("v", "image-reader"), category: "vision", enabled: true } as const;
    const settings = bindPurpose(
      { ...emptySettings(), modelLibrary: [vision, chat] },
      "chatChat",
      chat,
    );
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

  it("未填完的路由不接受发送，旧版完整配置仍可使用", () => {
    const model = { ...entry("chat", "text"), category: "text", enabled: true } as const;
    const settings = bindPurpose({ ...emptySettings(), modelLibrary: [model] }, "chatChat", model);
    for (const key of ["url", "apiKey", "model"]) {
      expect(
        conversationModels(patchLibraryEntry(settings, "chat", { [key]: "  " }), "chatChat").ready,
      ).toBe(false);
    }
    settings.chat.chatModelConfigs[0].libraryId = "";
    expect(conversationModels(settings, "chatChat")).toMatchObject({
      ready: true,
      activeEntryId: undefined,
    });
  });

  it("绑定 projectChat 不影响 chatChat 的读取，反之亦然", () => {
    const bound = bindPurpose(emptySettings(), "projectChat", entry("e1", "proj-model"));
    expect(getPurposeBinding(bound, "projectChat")?.model).toBe("proj-model");
    expect(getPurposeBinding(bound, "chatChat")).toBeNull();

    const swapped = bindPurpose(bound, "chatChat", entry("e2", "chat-model"));
    expect(getPurposeBinding(swapped, "chatChat")?.model).toBe("chat-model");
    // 聊天槽位变更不得覆盖项目槽位既有绑定。
    expect(getPurposeBinding(swapped, "projectChat")?.model).toBe("proj-model");
  });

  it("绑定携带 libraryId 引用（凭据与容量由库条目解析）", () => {
    const bound = bindPurpose(emptySettings(), "chatChat", entry("e1", "m"));
    expect(bound.chat.chatModelConfigs[0]?.libraryId).toBe("e1");
    expect(bound.chat.chatModelConfigs[0]?.active).toBe(true);
  });
  it.each(PURPOSE_DEFS)("绑定和解除 $title 仅影响该用途", ({ kind }) => {
    const initial = emptySettings();
    const bound = bindPurpose(initial, kind, entry("one", "model"));
    expect(PURPOSE_DEFS.filter((def) => getPurposeBinding(bound, def.kind))).toEqual([
      expect.objectContaining({ kind }),
    ]);
    expect(bindPurpose(bound, kind, null)).toEqual(initial);
  });

  it("移除或停用模型后保留引用供提示，不再提供给会话选择", () => {
    const model = { ...createEntry("text"), ...entry("one", "same-name") };
    const other = { ...model, id: "two" };
    const settings = bindPurpose(
      { ...emptySettings(), modelLibrary: [model, other] },
      "chatChat",
      model,
    );
    expect(entryUsageTitles(settings, model)).toEqual(["普通聊天"]);
    expect(entryUsageTitles(settings, other)).toEqual([]);
    const disabled = patchLibraryEntry(settings, model.id, { enabled: false });
    for (const current of [disabled, removeLibraryEntry(settings, model.id)]) {
      const binding = getPurposeBinding(current, "chatChat");
      expect(binding?.libraryId).toEqual("one");
      expect(findEnabledEntryForConfig(current.modelLibrary, binding)).toBeUndefined();
    }
    expect(
      findEnabledEntryForConfig(settings.modelLibrary, getPurposeBinding(settings, "chatChat")),
    ).toEqual(model);
  });
});
