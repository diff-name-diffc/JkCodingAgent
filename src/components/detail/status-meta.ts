/**
 * 状态双编码映射：tone 驱动 StatusPill 的配色与图标形状，label 提供中文文案。
 * 未知状态一律回退 neutral + 原文，不虚构成功。
 */
export type StatusTone = "success" | "error" | "running" | "warn" | "neutral" | "pending";

export type StatusDomain = "python" | "connection" | "mcp-server";

export interface StatusMeta {
  tone: StatusTone;
  label: string;
}

const PYTHON_STATUS: Record<string, StatusMeta> = {
  running: { tone: "running", label: "运行中" },
  done: { tone: "success", label: "已完成" },
  failed: { tone: "error", label: "执行失败" },
  stopped: { tone: "warn", label: "已停止" },
  idle: { tone: "neutral", label: "未运行" },
};

const CONNECTION_STATUS: Record<string, StatusMeta> = {
  checking: { tone: "running", label: "检查中" },
  not_configured: { tone: "neutral", label: "未配置" },
  healthy: { tone: "success", label: "正常" },
  degraded: { tone: "error", label: "异常" },
  invalid_config: { tone: "error", label: "配置无效" },
};

const MCP_SERVER_STATUS: Record<string, StatusMeta> = {
  disabled: { tone: "neutral", label: "已禁用" },
  healthy: { tone: "success", label: "正常" },
  invalid_config: { tone: "error", label: "配置无效" },
  spawn_failed: { tone: "warn", label: "启动失败" },
  connection_failed: { tone: "error", label: "连接失败" },
};

const DOMAIN_STATUS: Record<StatusDomain, Record<string, StatusMeta>> = {
  python: PYTHON_STATUS,
  connection: CONNECTION_STATUS,
  "mcp-server": MCP_SERVER_STATUS,
};

export function resolveStatusMeta(domain: StatusDomain, status: string): StatusMeta {
  return DOMAIN_STATUS[domain][status] ?? { tone: "neutral", label: status };
}
