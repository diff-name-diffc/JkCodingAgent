import { describe, expect, it } from "vitest";
import { isModelNotConfiguredError } from "./run-error-classify";

describe("isModelNotConfiguredError", () => {
  it("匹配宿主模型请求预校验与内核模型名缺失错误", () => {
    for (const message of [
      "模型 API Key 未配置，请先在设置中心配置模型服务凭据",
      "模型网关 URL 未配置，请先在设置中心配置 API Base URL",
      'Status { code: InvalidArgument, message: "model 不能为空" }',
      'Status { code: Unauthenticated, message: "凭证不能为空" }',
      "rpc error: 模型 API Key 未配置，请先在设置中心配置模型服务凭据",
    ]) {
      expect(isModelNotConfiguredError(message)).toBe(true);
    }
  });

  it("不匹配网络、HTTP 401/500 与普通对话错误", () => {
    for (const message of [
      'Status { code: Unauthenticated, message: "invalid api key (401)" }',
      "错误：请求失败：HTTP 500 Internal Server Error",
      "错误：网络连接超时，请检查网络后重试。",
      "",
      null,
      undefined,
    ]) {
      expect(isModelNotConfiguredError(message)).toBe(false);
    }
  });
});
