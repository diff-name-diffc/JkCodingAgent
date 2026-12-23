import { memo, useCallback, useEffect, useId, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, ChevronRight, RefreshCw, Search, X } from "lucide-react";
import type { AgentContext, AgentToolInfo, McpStatus } from "../../../types";
import { isMcpToolName } from "../../../lib/mcp-category-tools";
import { Input } from "../../ui/input";
import { Switch } from "../../ui/switch";
import { Button } from "../../ui/button";
import { Badge } from "../../ui/badge";
import { StatusPill } from "../../detail/StatusPill";
import { cn } from "../../../lib/cn";

const SEARCH_DEBOUNCE_MS = 200;
const GENERAL_GROUP = "通用";

export function ToolsTab({
  context,
  allowedTools,
  onChange,
  hideHeader = false,
  title = "工具配置",
}: {
  context: AgentContext;
  allowedTools: string[];
  onChange: (next: string[]) => void;
  hideHeader?: boolean;
  title?: string;
}) {
  const isChat = context === "chat";
  const [availableTools, setAvailableTools] = useState<AgentToolInfo[]>([]);
  const [loadingTools, setLoadingTools] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mcpStatus, setMcpStatus] = useState<McpStatus | null>(null);
  const [loadingMcp, setLoadingMcp] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [builtinCollapsed, setBuiltinCollapsed] = useState(false);
  const [mcpCollapsed, setMcpCollapsed] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const selectedOnlyId = useId();
  const searchId = useId();

  // 搜索输入防抖，避免每次击键都重算过滤。
  useEffect(() => {
    const timer = setTimeout(() => setQuery(searchInput.trim().toLowerCase()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadTools = useCallback(async () => {
    setLoadingTools(true);
    setLoadError(null);
    try {
      const tools = await invoke<AgentToolInfo[]>("aha_list_agent_tools", {
        context,
      });
      setAvailableTools(tools);
    } catch (error) {
      setLoadError(String(error));
    } finally {
      setLoadingTools(false);
    }
  }, [context]);

  // MCP 清单默认走新鲜窗口：聊天 run 已预热缓存时直接复用，
  // 避免每次打开设置页都拉起全部服务器进程。
  const loadMcpStatus = useCallback(async () => {
    setLoadingMcp(true);
    setMcpError(null);
    try {
      // 不传 projectPath / forceRefresh：全局作用域 + 新鲜窗口缓存。
      setMcpStatus(await invoke<McpStatus>("mcp_status"));
    } catch (error) {
      setMcpError(String(error));
    } finally {
      setLoadingMcp(false);
    }
  }, []);

  useEffect(() => {
    loadTools();
    if (isChat) loadMcpStatus();
  }, [loadTools, loadMcpStatus, isChat]);

  const refreshAll = useCallback(() => {
    loadTools();
    if (isChat) loadMcpStatus();
  }, [loadTools, loadMcpStatus, isChat]);

  const selectedSet = useMemo(() => new Set(allowedTools), [allowedTools]);

  const toggleTool = useCallback(
    (name: string) => {
      const next = selectedSet.has(name)
        ? allowedTools.filter((t) => t !== name)
        : [...allowedTools, name];
      onChange(next);
    },
    [allowedTools, onChange, selectedSet],
  );

  const matchesFilters = useCallback(
    (name: string, description: string) => {
      if (selectedOnly && !selectedSet.has(name)) return false;
      if (!query) return true;
      return name.toLowerCase().includes(query) || description.toLowerCase().includes(query);
    },
    [query, selectedOnly, selectedSet],
  );

  // 内置工具按 name 前缀分组（如 browser_*）；只有一个成员的前缀并入「通用」。
  const groups = useMemo(() => {
    const visible = availableTools.filter((tool) =>
      matchesFilters(tool.name, tool.description ?? ""),
    );

    const byPrefix = new Map<string, AgentToolInfo[]>();
    for (const tool of visible) {
      const underscore = tool.name.indexOf("_");
      const prefix = underscore > 0 ? tool.name.slice(0, underscore) : GENERAL_GROUP;
      const list = byPrefix.get(prefix);
      if (list) list.push(tool);
      else byPrefix.set(prefix, [tool]);
    }

    const general: AgentToolInfo[] = [];
    const named: Array<{ title: string; tools: AgentToolInfo[] }> = [];
    for (const [prefix, tools] of byPrefix) {
      if (prefix === GENERAL_GROUP || tools.length === 1) {
        general.push(...tools);
      } else {
        named.push({ title: `${prefix}_*`, tools });
      }
    }
    named.sort((a, b) => a.title.localeCompare(b.title));
    for (const group of named) group.tools.sort((a, b) => a.name.localeCompare(b.name));
    if (general.length > 0) {
      general.sort((a, b) => a.name.localeCompare(b.name));
      named.push({ title: GENERAL_GROUP, tools: general });
    }
    return named;
  }, [availableTools, matchesFilters]);

  // MCP 工具按服务器分组；过滤与内置工具共用搜索/仅看已选规则。
  const mcpGroups = useMemo(() => {
    if (!isChat || !mcpStatus) return [];
    return mcpStatus.servers
      .map((server) => ({
        server,
        tools: server.tools.filter((tool) => matchesFilters(tool.exposedName, tool.description)),
      }))
      .filter((group) => group.tools.length > 0);
  }, [isChat, mcpStatus, matchesFilters]);

  const mcpToolTotal = useMemo(
    () => (mcpStatus ? mcpStatus.servers.reduce((sum, server) => sum + server.tools.length, 0) : 0),
    [mcpStatus],
  );

  // 已勾选但当前状态里不存在的 MCP 名字（服务器/工具改名或被移除），
  // 列出来供一键移除，避免名单里留下永远匹配不到的幽灵条目。
  const staleMcpNames = useMemo(() => {
    if (!isChat || !mcpStatus) return [];
    const known = new Set(
      mcpStatus.servers.flatMap((server) => server.tools.map((tool) => tool.exposedName)),
    );
    return allowedTools.filter((name) => isMcpToolName(name) && !known.has(name));
  }, [isChat, mcpStatus, allowedTools]);

  return (
    <div className="space-y-5">
      {!hideHeader && (
        <div className="space-y-1.5">
          <h4 className="m-0 text-xs font-semibold text-foreground">{title}</h4>
          <p className="text-xs leading-5 text-muted-foreground">
            {isChat
              ? "普通工具未选择时使用默认工具集；MCP 工具仅在显式勾选后注入该分类聊天。服务器级启停在「MCP 服务器」页管理。"
              : "选择当前智能体可使用的内置工具。未选择时使用默认工具集。"}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border-subtle bg-card p-3">
        <div className="relative min-w-52 flex-1">
          <label htmlFor={searchId} className="sr-only">
            搜索工具
          </label>
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id={searchId}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="搜索工具（名称 / 描述）"
            className="h-8 pl-8 text-xs"
            spellCheck={false}
          />
        </div>

        <div className="flex items-center gap-2">
          <Switch
            id={selectedOnlyId}
            checked={selectedOnly}
            onCheckedChange={setSelectedOnly}
            aria-label="仅看已选"
          />
          <label
            htmlFor={selectedOnlyId}
            className="cursor-pointer text-xs text-foreground-secondary"
          >
            仅看已选
          </label>
        </div>

        {!isChat && (
          <span className="text-xs text-muted-foreground">
            {loadingTools ? "正在发现工具…" : `已发现 ${availableTools.length} 个工具`}
          </span>
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={refreshAll}
          disabled={loadingTools || loadingMcp}
        >
          <RefreshCw
            className={loadingTools || loadingMcp ? "animate-spin" : ""}
            aria-hidden="true"
          />
          刷新工具
        </Button>
      </div>

      {loadError && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          <span>工具列表加载失败：{loadError}</span>
          <Button type="button" variant="outline" size="sm" onClick={refreshAll}>
            重试
          </Button>
        </div>
      )}

      {isChat && (
        <ToolSectionHeader
          title="普通工具"
          count={availableTools.length}
          hint={loadingTools ? "正在发现工具…" : undefined}
          collapsed={builtinCollapsed}
          onToggle={() => setBuiltinCollapsed((value) => !value)}
        />
      )}
      {!builtinCollapsed &&
        (groups.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-subtle px-4 py-6 text-center text-xs text-muted-foreground">
            {availableTools.length === 0 ? "暂未发现可用工具" : "没有匹配的工具"}
          </p>
        ) : (
          <div className="space-y-3">
            {groups.map((group) => (
              <section key={group.title} className="space-y-1.5">
                <h4 className="m-0 text-[11px] font-medium text-muted-foreground">
                  {group.title} · {group.tools.length}
                </h4>
                <div className="space-y-1.5">
                  {group.tools.map((tool) => (
                    <ToolOptionRow
                      key={tool.name}
                      tool={tool}
                      checked={selectedSet.has(tool.name)}
                      onToggle={toggleTool}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ))}

      {isChat && (
        <div className="space-y-3 pt-2">
          <ToolSectionHeader
            title="MCP 工具"
            count={mcpToolTotal}
            hint={
              loadingMcp
                ? "正在加载 MCP 清单…"
                : mcpStatus && mcpToolTotal === 0
                  ? "全局未配置可用的 MCP 工具"
                  : undefined
            }
            collapsed={mcpCollapsed}
            onToggle={() => setMcpCollapsed((value) => !value)}
          />

          {!mcpCollapsed && mcpError && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              role="alert"
            >
              <span>MCP 清单加载失败：{mcpError}</span>
              <Button type="button" variant="outline" size="sm" onClick={refreshAll}>
                重新检查
              </Button>
            </div>
          )}

          {!mcpCollapsed && (
            <>
              {mcpGroups.length === 0 ? (
                !loadingMcp &&
                !mcpError && (
                  <p className="rounded-lg border border-dashed border-border-subtle px-4 py-6 text-center text-xs text-muted-foreground">
                    {mcpToolTotal > 0 ? "没有匹配的 MCP 工具" : "暂无可勾选的 MCP 工具"}
                  </p>
                )
              ) : (
                <div className="space-y-4">
                  {mcpGroups.map(({ server, tools }) => (
                    <section key={server.name} className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusPill domain="mcp-server" status={server.state} />
                        <h4 className="m-0 text-xs font-semibold text-foreground">{server.name}</h4>
                        <span className="text-[11px] text-muted-foreground">
                          · {tools.length} 个匹配工具
                        </span>
                        {server.state !== "healthy" && server.summary && (
                          <span
                            className="min-w-0 flex-1 truncate text-right text-[11px] text-muted-foreground"
                            title={server.summary}
                          >
                            {server.summary}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        {tools.map((tool) => (
                          <ToolOptionRow
                            key={tool.exposedName}
                            tool={{ name: tool.exposedName, description: tool.description }}
                            checked={selectedSet.has(tool.exposedName)}
                            onToggle={toggleTool}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}

              {staleMcpNames.length > 0 && (
                <div className="space-y-2 rounded-xl border border-warning/30 bg-warning/5 p-3">
                  <p className="text-xs font-medium text-warning">
                    已失效的 MCP 工具（服务器或工具已变更）
                  </p>
                  {staleMcpNames.map((name) => (
                    <div
                      key={name}
                      className="flex items-center justify-between gap-3 rounded-md bg-card px-2.5 py-1.5"
                    >
                      <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
                        {name}
                      </code>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px] text-destructive"
                        title="从允许列表移除"
                        onClick={() => toggleTool(name)}
                      >
                        <X className="size-3" aria-hidden="true" />
                        移除
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ToolSectionHeader({
  title,
  count,
  hint,
  collapsed,
  onToggle,
}: {
  title: string;
  count: number;
  hint?: string;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="flex min-h-9 w-full items-center gap-2 rounded-lg border border-border-subtle bg-card px-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
      onClick={onToggle}
      aria-expanded={!collapsed}
    >
      {collapsed ? (
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
      ) : (
        <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      <span className="text-xs font-semibold text-foreground">{title}</span>
      <Badge variant="neutral" className="tabular-nums">
        {count}
      </Badge>
      {hint && <span className="ml-auto truncate text-[11px] text-muted-foreground">{hint}</span>}
    </button>
  );
}

const ToolOptionRow = memo(function ToolOptionRow({
  tool,
  checked,
  onToggle,
}: {
  tool: AgentToolInfo;
  checked: boolean;
  onToggle: (name: string) => void;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors",
        checked
          ? "border-primary-border bg-primary-subtle/60"
          : "border-border-subtle bg-card hover:bg-muted/50",
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={() => onToggle(tool.name)}
        className="mt-0.5 size-3.5 shrink-0 rounded"
      />
      <span className="min-w-0 flex-1">
        <span className="block break-all font-mono text-xs font-medium text-foreground">
          {tool.name}
        </span>
        <span className="mt-0.5 line-clamp-2 block text-[11px] leading-4 text-muted-foreground">
          {tool.description || "暂无描述"}
        </span>
      </span>
    </label>
  );
});
