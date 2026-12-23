/**
 * 「模型未配置或配置不完整」错误识别：命中后端稳定错误子串时，在错误提示旁
 * 提供「配置模型」深链（当前用于架构助手发送失败提示）。
 *
 * 后端稳定错误串特征：
 * - 「模型服务缺少 …」：模型服务完整性预校验（缺 API Key / Base URL / 模型名）
 * - 「LLM API Key 未配置」：聊天会话默认缺失提示
 * - 「未配置视觉模型」/「URL 或模型名为空」：视觉模型槽位缺失或不完整
 * - 「视觉模型未配置」「视觉模型缺少 API Key」：视觉工具凭据缺失
 * - 「图片生成 API Key 未配置」/「图片编辑 API Key 未配置」：图片工具凭据缺失
 *
 * 刻意排除「未配置安全审查」（SSH 审查门禁错误）：修复入口是审查模型槽位而非
 * 模型服务分类页。子串匹配对上层包装文案免疫；后端文案改动时需同步本表与测试。
 */
const MODEL_NOT_CONFIGURED_MARKERS = [
  "模型服务缺少",
  "LLM API Key 未配置",
  "未配置视觉模型",
  "URL 或模型名为空",
  "视觉模型未配置",
  "视觉模型缺少 API Key",
  "图片生成 API Key 未配置",
  "图片编辑 API Key 未配置",
] as const;

export function isModelNotConfiguredError(text: string | null | undefined): boolean {
  if (!text) return false;
  return MODEL_NOT_CONFIGURED_MARKERS.some((marker) => text.includes(marker));
}
