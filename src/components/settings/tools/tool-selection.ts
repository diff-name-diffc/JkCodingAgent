import type { AgentToolGroup, AgentToolInfo } from "../../../types";
import { isMcpToolName } from "../../../lib/mcp-category-tools";

// 与 Rust ToolSurfacePolicy::for_selection 同源。历史空数组和仅含下线工具的记录表示默认全量。
export const BUSINESS_TOOLS_OFF = "@business:none";

export const TOOL_GROUPS = {
  ssh: { title: "SSH 运维", hint: "服务器、远程命令、目录同步与备忘录" },
  ssh_term: { title: "交互终端", hint: "打开会话、收发按键与读取屏幕" },
  log_snapshot: { title: "日志快照", hint: "发现日志、同步快照与检索原文" },
  media: { title: "图片处理", hint: "生成、编辑与下载图片" },
  browser: { title: "内置浏览器", hint: "打开网址或已授权的本地文件" },
} satisfies Record<AgentToolGroup, { title: string; hint: string }>;

export function businessSelection(catalog: AgentToolInfo[], allowed: string[]) {
  const saved = new Set(allowed);
  const explicit = catalog.filter((tool) => saved.has(tool.name));
  const off = saved.has(BUSINESS_TOOLS_OFF);
  const defaults = !off && explicit.length === 0;
  const active = new Set((off ? [] : defaults ? catalog : explicit).map((tool) => tool.name));
  return { active, defaults };
}

/** 按当前实际授权增减，不能把取消最后一项误存成默认全开，也不能影响外部 MCP。 */
export function changeBusinessTools(
  active: Set<string>,
  allowed: string[],
  names: string[],
  enabled: boolean,
) {
  const next = new Set(active);
  for (const name of names) {
    if (enabled) next.add(name);
    else next.delete(name);
  }
  return [...(next.size ? next : [BUSINESS_TOOLS_OFF]), ...allowed.filter(isMcpToolName)];
}

export function groupBusinessTools(
  catalog: AgentToolInfo[],
  active: Set<string>,
  query: string,
  enabledOnly: boolean,
) {
  return (Object.keys(TOOL_GROUPS) as AgentToolGroup[]).flatMap((group) => {
    const { title, hint } = TOOL_GROUPS[group];
    const matchesGroup = title.toLowerCase().includes(query);
    const tools = catalog.filter((tool) => tool.group === group);
    const visible = tools.filter(
      (tool) =>
        (!enabledOnly || active.has(tool.name)) &&
        (matchesGroup ||
          tool.name.toLowerCase().includes(query) ||
          tool.description.toLowerCase().includes(query)),
    );
    if (!visible.length) return [];
    const count = tools.filter((tool) => active.has(tool.name)).length;
    return [{ group, title, hint, tools, visible, count }];
  });
}
