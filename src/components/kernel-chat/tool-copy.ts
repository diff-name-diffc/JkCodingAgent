import type { ToolBlock, ToolStatus } from "../../kernel/chat-types";

const STATUS_LABEL: Record<ToolStatus, string> = {
  running: "执行中",
  interactive: "后台进程未退出",
  error: "失败",
  success: "完成",
  cancelled: "已取消",
  unknown: "结果未知",
};

export function formatToolCopyText(tool: ToolBlock, threadId: string): string {
  const duration =
    tool.durationMs == null || tool.durationMs < 0
      ? "未知"
      : tool.durationMs < 1000
        ? `${Math.round(tool.durationMs)}ms`
        : `${(tool.durationMs / 1000).toFixed(1)}s (${tool.durationMs}ms)`;
  return [
    `工具名称: ${tool.name}`,
    `状态: ${STATUS_LABEL[tool.status]}`,
    `耗时: ${duration}`,
    `会话 ID: ${threadId}`,
    "",
    "调用参数:",
    tool.arguments?.trim() || "(未记录参数)",
    "",
    "响应输出:",
    tool.output?.trim() || "(未记录响应输出)",
  ].join("\n");
}
