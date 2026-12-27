import { describe, expect, it } from "vitest";
import { loadJson, saveJson, type JsonStorage } from "./local-storage";

function memoryStorage(initial: Record<string, string> = {}): JsonStorage & {
  data: Record<string, string>;
} {
  return {
    data: { ...initial },
    getItem(key) {
      return this.data[key] ?? null;
    },
    setItem(key, value) {
      this.data[key] = value;
    },
  };
}

describe("local-storage JSON 读写", () => {
  it("正常读写 JSON，空键返回 fallback", () => {
    const storage = memoryStorage();
    saveJson("k", { width: 320 }, storage);
    expect(loadJson("k", { width: 0 }, storage)).toEqual({ width: 320 });
    expect(loadJson("missing", "fallback", storage)).toBe("fallback");
  });

  it("损坏 JSON 与抛错的 storage 均回退默认值且不抛出", () => {
    const storage = memoryStorage({ bad: "{oops" });
    expect(loadJson("bad", 42, storage)).toBe(42);
    const throwing: JsonStorage = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("quota");
      },
    };
    expect(loadJson("any", "safe", throwing)).toBe("safe");
    expect(() => saveJson("any", 1, throwing)).not.toThrow();
    expect(() => saveJson("cycle", BigInt(1), storage)).not.toThrow();
  });

  it("无 window.localStorage（storage=null）时安全降级", () => {
    expect(loadJson("k", 7, null)).toBe(7);
    expect(() => saveJson("k", 7, null)).not.toThrow();
  });
});
