/**
 * 模型路由缺失关键配置的错误识别，用于在架构助手发送失败提示旁展示「配置模型」入口。
 * 匹配宿主请求头预校验与内核模型名解析的稳定文案；普通 HTTP 401/网络错误不命中。
 */
const MODEL_NOT_CONFIGURED_MARKERS = [
  "模型 API Key 未配置",
  "模型网关 URL 未配置",
  "model 不能为空",
  "凭证不能为空",
] as const;

export function isModelNotConfiguredError(text: string | null | undefined): boolean {
  if (!text) return false;
  return MODEL_NOT_CONFIGURED_MARKERS.some((marker) => text.includes(marker));
}
