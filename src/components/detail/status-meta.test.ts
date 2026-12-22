import { describe, expect, it } from "vitest";
import { resolveStatusMeta } from "./status-meta";

describe("resolveStatusMeta", () => {
  it("python 域含 stopped/idle，failed 为 error tone", () => {
    expect(resolveStatusMeta("python", "running").tone).toBe("running");
    expect(resolveStatusMeta("python", "done")).toEqual({ tone: "success", label: "已完成" });
    expect(resolveStatusMeta("python", "failed")).toEqual({ tone: "error", label: "执行失败" });
    expect(resolveStatusMeta("python", "stopped")).toEqual({ tone: "warn", label: "已停止" });
    expect(resolveStatusMeta("python", "idle")).toEqual({ tone: "neutral", label: "未运行" });
  });

  it("connection 域区分 degraded 与 invalid_config", () => {
    expect(resolveStatusMeta("connection", "checking")).toEqual({
      tone: "running",
      label: "检查中",
    });
    expect(resolveStatusMeta("connection", "not_configured")).toEqual({
      tone: "neutral",
      label: "未配置",
    });
    expect(resolveStatusMeta("connection", "healthy")).toEqual({ tone: "success", label: "正常" });
    expect(resolveStatusMeta("connection", "degraded")).toEqual({ tone: "error", label: "异常" });
    expect(resolveStatusMeta("connection", "invalid_config")).toEqual({
      tone: "error",
      label: "配置无效",
    });
  });

  it("mcp-server 域五态双编码，spawn_failed 为 warn", () => {
    expect(resolveStatusMeta("mcp-server", "disabled")).toEqual({
      tone: "neutral",
      label: "已禁用",
    });
    expect(resolveStatusMeta("mcp-server", "healthy")).toEqual({ tone: "success", label: "正常" });
    expect(resolveStatusMeta("mcp-server", "invalid_config")).toEqual({
      tone: "error",
      label: "配置无效",
    });
    expect(resolveStatusMeta("mcp-server", "spawn_failed")).toEqual({
      tone: "warn",
      label: "启动失败",
    });
    expect(resolveStatusMeta("mcp-server", "connection_failed")).toEqual({
      tone: "error",
      label: "连接失败",
    });
  });

  it("未知状态回退 neutral + 原文（不虚构成功）", () => {
    expect(resolveStatusMeta("python", "weird-state")).toEqual({
      tone: "neutral",
      label: "weird-state",
    });
    expect(resolveStatusMeta("python", "")).toEqual({ tone: "neutral", label: "" });
  });
});
