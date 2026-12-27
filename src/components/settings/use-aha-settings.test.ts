import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AhaSettingsV2, ChatCategoryAgentConfig } from "../../types";
import type { AhaSettingsStore } from "./use-aha-settings";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  toastError: vi.fn(),
  subscribe: null as null | ((subscriber: () => void) => () => void),
  read: null as null | (() => AhaSettingsStore),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../Toast", () => ({ toast: { error: mocks.toastError } }));
vi.mock("../../lib/query-client", () => ({
  queryClient: { invalidateQueries: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: (
    subscribe: (subscriber: () => void) => () => void,
    getSnapshot: () => AhaSettingsStore,
  ) => {
    mocks.subscribe = subscribe;
    mocks.read = getSnapshot;
    return getSnapshot();
  },
}));

const initialSettings = { theme: "system" } as AhaSettingsV2;
const initialCategory: ChatCategoryAgentConfig = {
  categoryId: "category-a",
  categoryName: "工程",
  allowedTools: [],
  systemPrompt: "原提示词",
  projectDirectories: [],
  createdAt: "2026-10-16T00:00:00Z",
  updatedAt: "2026-10-16T00:00:00Z",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let unsubscribe: (() => void) | undefined;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  mocks.invoke.mockReset();
  mocks.toastError.mockReset();
  mocks.subscribe = null;
  mocks.read = null;
});

afterEach(() => {
  unsubscribe?.();
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function loadStore(
  saveCategories: (configs: ChatCategoryAgentConfig[]) => Promise<ChatCategoryAgentConfig[]>,
) {
  mocks.invoke.mockImplementation((command, args) => {
    switch (command) {
      case "aha_get_settings_v2":
        return Promise.resolve(initialSettings);
      case "aha_get_chat_category_agent_configs":
        return Promise.resolve([initialCategory]);
      case "aha_save_settings_v2":
        return Promise.resolve(args.settings);
      case "aha_save_chat_category_agent_configs":
        return saveCategories(args.configs);
      default:
        throw new Error(`未模拟的命令：${command}`);
    }
  });
  // useSyncExternalStore 已替换为测试订阅器，直接连接模块级保存管线。
  const { useAhaSettingsStore: connectStore } = await import("./use-aha-settings");
  connectStore();
  unsubscribe = mocks.subscribe!(() => {});
  await vi.advanceTimersByTimeAsync(0);
  return mocks.read!;
}

describe("分类工程目录自动保存", () => {
  it("读取失败不允许写入空设置，原地重试恢复完整配置", async () => {
    mocks.invoke.mockRejectedValueOnce(new Error("无法读库")).mockResolvedValueOnce([]);
    const { useAhaSettingsStore: connectStore } = await import("./use-aha-settings");
    connectStore();
    unsubscribe = mocks.subscribe!(() => {});
    await vi.advanceTimersByTimeAsync(0);
    const read = mocks.read!;
    expect(read()).toMatchObject({ settings: null, loading: false });
    read().updateSettings(() => initialSettings);
    expect(read().dirty).toBe(false);
    mocks.invoke.mockResolvedValueOnce(initialSettings).mockResolvedValueOnce([initialCategory]);
    const retry = read().retryLoad();
    expect(read().loading).toBe(true);
    await retry;
    expect(read()).toMatchObject({
      settings: initialSettings,
      chatCategoryConfigs: [initialCategory],
      loading: false,
    });
  });
  it("回填服务端 canonical 路径，异步目录选择继续基于最新目录追加", async () => {
    const read = await loadStore(async (configs) =>
      configs.map((config) => ({
        ...config,
        projectDirectories: config.projectDirectories.map((path) =>
          path.replace("/linked/", "/real/"),
        ),
      })),
    );
    const originalStore = read();
    originalStore.updateChatCategoryConfigs((configs) =>
      configs.map((config) => ({ ...config, projectDirectories: ["/linked/project-a"] })),
    );
    await originalStore.flush();
    expect(read().chatCategoryConfigs[0].projectDirectories).toEqual(["/real/project-a"]);

    // 模拟选择器打开期间完成自动保存，再使用打开前捕获的 action 添加另一目录。
    originalStore.updateChatCategoryConfigs((configs) =>
      configs.map((config) => ({
        ...config,
        projectDirectories: [...config.projectDirectories, "/real/project-b"],
      })),
    );
    expect(read().chatCategoryConfigs[0].projectDirectories).toEqual([
      "/real/project-a",
      "/real/project-b",
    ]);
  });

  it("保存期间的新目录和提示词不被旧响应覆盖，补存后再回填 canonical 路径", async () => {
    const first = deferred<ChatCategoryAgentConfig[]>();
    const second = deferred<ChatCategoryAgentConfig[]>();
    const requests: ChatCategoryAgentConfig[][] = [];
    const read = await loadStore((configs) => {
      requests.push(configs);
      return requests.length === 1 ? first.promise : second.promise;
    });
    read().updateChatCategoryConfigs((configs) =>
      configs.map((config) => ({ ...config, projectDirectories: ["/linked/project-a"] })),
    );
    const saving = read().flush();
    const done = vi.fn();
    void saving.then(done);
    await vi.advanceTimersByTimeAsync(0);
    read().updateChatCategoryConfigs((configs) =>
      configs.map((config) => ({
        ...config,
        systemPrompt: "新提示词",
        projectDirectories: [...config.projectDirectories, "/real/project-b"],
      })),
    );
    first.resolve([{ ...requests[0][0], projectDirectories: ["/real/project-a"] }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
    expect(requests).toHaveLength(2);
    expect(requests[1][0]).toMatchObject({
      systemPrompt: "新提示词",
      projectDirectories: ["/linked/project-a", "/real/project-b"],
    });
    expect(read().chatCategoryConfigs[0]).toEqual(requests[1][0]);

    second.resolve([
      { ...requests[1][0], projectDirectories: ["/real/project-a", "/real/project-b"] },
    ]);
    expect(await saving).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(requests).toHaveLength(2);
    expect(read().chatCategoryConfigs[0]).toMatchObject({
      systemPrompt: "新提示词",
      projectDirectories: ["/real/project-a", "/real/project-b"],
    });
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("保存失败后保持未保存，立即重试成功，分类写入不重写全局设置", async () => {
    const save = vi
      .fn(async (configs: ChatCategoryAgentConfig[]) => configs)
      .mockRejectedValueOnce(new Error("目录不存在"));
    const read = await loadStore(save);
    read().updateChatCategoryConfigs((configs) =>
      configs.map((c) => ({ ...c, systemPrompt: "稍后重试" })),
    );
    expect(await read().flush()).toBe(false);
    expect(read()).toMatchObject({ dirty: true, saving: false });
    expect(read().saveError?.message).toContain("目录不存在");
    expect(await read().flush()).toBe(true);
    expect(read()).toMatchObject({ dirty: false, saveError: null });
    expect(save).toHaveBeenCalledTimes(2);
    expect(mocks.invoke.mock.calls.some(([cmd]) => cmd === "aha_save_settings_v2")).toBe(false);
  });

  it("刷新先提交分类修改，刷新中的新编辑不会被旧快照回填", async () => {
    const save = vi.fn(async (configs: ChatCategoryAgentConfig[]) => configs);
    const read = await loadStore(save);
    read().updateChatCategoryConfigs((configs) =>
      configs.map((c) => ({ ...c, systemPrompt: "先写入" })),
    );
    const stale = deferred<ChatCategoryAgentConfig[]>();
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((cmd, args) =>
      cmd === "aha_get_chat_category_agent_configs" ? stale.promise : original(cmd, args),
    );
    const refresh = read().reloadChatCategoryConfigs();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
    read().updateChatCategoryConfigs((configs) =>
      configs.map((c) => ({ ...c, systemPrompt: "最新编辑" })),
    );
    stale.resolve([initialCategory]);
    await refresh;
    expect(read().chatCategoryConfigs[0].systemPrompt).toBe("最新编辑");
    expect(read().dirty).toBe(true);
    expect(await read().flush()).toBe(true);
  });

  it("刷新与编辑发生在同一事件循环时，未进入保存队列的内容不会被读取覆盖", async () => {
    const read = await loadStore(async (configs) => configs);
    const refresh = read().reloadChatCategoryConfigs();
    read().updateChatCategoryConfigs((configs) =>
      configs.map((c) => ({ ...c, systemPrompt: "保留本地编辑" })),
    );
    await refresh;
    expect(read().chatCategoryConfigs[0].systemPrompt).toBe("保留本地编辑");
    expect(read().dirty).toBe(true);
  });

  it("切换模型与设置面板共享最新状态，即使已有保存请求在途", async () => {
    const read = await loadStore(async (configs) => configs);
    const first = deferred<AhaSettingsV2>();
    mocks.invoke.mockReturnValueOnce(first.promise);
    read().updateSettings((prev) => ({ ...prev, theme: "dark" }));
    const saving = read().flush();
    await vi.advanceTimersByTimeAsync(0);
    const { saveAhaSettingsUpdate } = await import("./use-aha-settings");
    const switched = saveAhaSettingsUpdate((prev) => ({
      ...prev,
      chat: {
        ...prev.chat,
        chatModelConfigs: [
          { libraryId: "new", active: true, model: "新模型", url: "", apiKey: "" },
        ],
      },
    }));
    await vi.advanceTimersByTimeAsync(0);
    first.resolve({ ...initialSettings, theme: "dark" });
    expect(await saving).toBe(true);
    expect(await switched).toMatchObject({
      theme: "dark",
      chat: { chatModelConfigs: [{ libraryId: "new" }] },
    });
    read().updateSettings((prev) => ({ ...prev, theme: "light" }));
    await read().flush();
    expect(read().settings?.chat.chatModelConfigs[0].libraryId).toBe("new");
    expect(
      mocks.invoke.mock.calls.some(([cmd]) => cmd === "aha_save_chat_category_agent_configs"),
    ).toBe(false);
  });

  it("分类增删改后刷新单例并重置已删除的选中分类", async () => {
    const read = await loadStore(async (configs) => configs);
    const { refreshCachedChatCategories } = await import("./use-aha-settings");
    const next = { ...initialCategory, categoryId: "category-b", categoryName: "日常" };
    mocks.invoke.mockResolvedValueOnce([initialCategory, next]);
    await refreshCachedChatCategories();
    expect(read().chatCategoryConfigs).toHaveLength(2);
    mocks.invoke.mockResolvedValueOnce([{ ...next, categoryName: "新名称" }]);
    await refreshCachedChatCategories();
    expect(read().chatCategoryConfigs[0].categoryName).toBe("新名称");
    expect(read().activeChatCategoryId).toBe("category-b");
  });

  it("删除尚未落盘的分类只清理对应草稿，其他分类仍然能保存", async () => {
    const save = vi.fn(async (configs: ChatCategoryAgentConfig[]) => configs);
    const read = await loadStore(save);
    const { refreshCachedChatCategories } = await import("./use-aha-settings");
    const other = { ...initialCategory, categoryId: "category-b" };
    mocks.invoke.mockResolvedValueOnce([initialCategory, other]);
    await refreshCachedChatCategories();
    read().updateChatCategoryConfigs((configs) =>
      configs.map((c) => ({ ...c, systemPrompt: "新提示词" })),
    );
    const original = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation((cmd, args) =>
      cmd === "aha_get_chat_category_agent_configs"
        ? Promise.resolve([{ ...other, systemPrompt: "新提示词" }])
        : original(cmd, args),
    );
    await refreshCachedChatCategories("category-a");
    expect(save.mock.calls).toEqual([[[{ ...other, systemPrompt: "新提示词" }]]]);
    expect(read().activeChatCategoryId).toBe("category-b");
    expect(read().dirty).toBe(false);
  });
});
