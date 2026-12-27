import { describe, expect, it, vi } from "vitest";
import {
  flushAllSaveSources,
  getSaveSourcesSnapshot,
  hasDirtySaveSources,
  publishSaveSource,
  registerSaveSource,
  subscribeSaveSources,
} from "./save-sources";

// 注册表为模块级单例：各用例注册的项在用例内自行注销，用例间快照归零。

describe("save-sources 注册表", () => {
  it("注册即出现在快照，注销后移除", () => {
    const unregister = registerSaveSource("a", async () => true);
    expect(getSaveSourcesSnapshot()).toHaveLength(1);
    const flush = vi.fn(async () => true);
    const unregisterB = registerSaveSource("b", flush);
    expect(getSaveSourcesSnapshot()).toHaveLength(2);
    unregisterB();
    expect(getSaveSourcesSnapshot()).toHaveLength(1);
    unregister();
    expect(getSaveSourcesSnapshot()).toHaveLength(0);
  });

  it("publish 推送快照且同值不通知订阅者", () => {
    const flush = async () => true;
    const unregister = registerSaveSource("a", flush);
    const subscriber = vi.fn();
    const unsubscribe = subscribeSaveSources(subscriber);

    publishSaveSource("a", { mode: "auto", dirty: true, saving: false, hasError: false });
    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(hasDirtySaveSources()).toBe(true);
    const afterChange = getSaveSourcesSnapshot();

    // 同值重复发布：不通知、快照引用不变。
    publishSaveSource("a", { mode: "auto", dirty: true, saving: false, hasError: false });
    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(getSaveSourcesSnapshot()).toBe(afterChange);

    // 未注册 id 为 no-op。
    publishSaveSource("missing", { mode: "manual", dirty: true, saving: true, hasError: true });
    expect(subscriber).toHaveBeenCalledTimes(1);

    unsubscribe();
    unregister();
  });

  it("flush 引用保留：发布新状态后 flush 不变", () => {
    const flush = vi.fn(async () => true);
    const unregister = registerSaveSource("a", flush);
    publishSaveSource("a", { mode: "manual", dirty: true, saving: false, hasError: false });
    const source = getSaveSourcesSnapshot().find(() => true)!;
    expect(source.mode).toBe("manual");
    expect(source.flush).toBe(flush);
    unregister();
  });

  it("StrictMode 双挂载：旧清理函数不误删新注册", () => {
    const flush1 = async () => true;
    const flush2 = async () => true;
    const unregister1 = registerSaveSource("a", flush1);
    const unregister2 = registerSaveSource("a", flush2); // 覆盖注册
    unregister1(); // 旧清理：源已换 flush2，不应删除
    expect(getSaveSourcesSnapshot()).toHaveLength(1);
    unregister2();
    expect(getSaveSourcesSnapshot()).toHaveLength(0);
  });

  it("flushAllSaveSources 只调 dirty 源", async () => {
    const dirtyFlush = vi.fn(async () => true);
    const cleanFlush = vi.fn(async () => true);
    const un1 = registerSaveSource("dirty", dirtyFlush);
    const un2 = registerSaveSource("clean", cleanFlush);
    publishSaveSource("dirty", { mode: "auto", dirty: true, saving: false, hasError: false });
    // clean 源保持注册缺省（idle）。
    await flushAllSaveSources();
    expect(dirtyFlush).toHaveBeenCalledTimes(1);
    expect(cleanFlush).not.toHaveBeenCalled();
    un1();
    un2();
  });

  it("订阅退订后不再收通知", () => {
    const unregister = registerSaveSource("a", async () => true);
    const subscriber = vi.fn();
    const unsubscribe = subscribeSaveSources(subscriber);
    publishSaveSource("a", { mode: "auto", dirty: false, saving: true, hasError: false });
    expect(subscriber).toHaveBeenCalledTimes(1);
    unsubscribe();
    publishSaveSource("a", { mode: "auto", dirty: true, saving: false, hasError: false });
    expect(subscriber).toHaveBeenCalledTimes(1);
    unregister();
  });

  it("等待已经在途的源，失败时返回 false，重试后可关闭", async () => {
    let resolve!: (value: boolean) => void;
    const first = new Promise<boolean>((done) => {
      resolve = done;
    });
    const clean = { mode: "auto" as const, dirty: false, saving: false, hasError: false };
    const flush = vi
      .fn(async () => {
        publishSaveSource("mcp", clean);
        return true;
      })
      .mockReturnValueOnce(first);
    const unregister = registerSaveSource("mcp", flush);
    publishSaveSource("mcp", { ...clean, saving: true });
    const close = flushAllSaveSources();
    expect(flush).toHaveBeenCalledTimes(1);
    publishSaveSource("mcp", { ...clean, hasError: true });
    resolve(false);
    expect(await close).toBe(false);
    expect(hasDirtySaveSources()).toBe(true);
    expect(await flushAllSaveSources()).toBe(true);
    unregister();
  });

  it("旧实例的保存完成不会覆盖新实例的待保存状态", async () => {
    const old = async () => true;
    const unregisterOld = registerSaveSource("ssh", old);
    const unregister = registerSaveSource("ssh", async () => false);
    const clean = { mode: "auto" as const, dirty: false, saving: false, hasError: false };
    publishSaveSource("ssh", { ...clean, dirty: true });
    publishSaveSource("ssh", clean, old);
    unregisterOld();
    expect(await flushAllSaveSources()).toBe(false);
    unregister();
  });
});
