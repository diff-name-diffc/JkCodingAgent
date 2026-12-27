import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import {
  FileSearch,
  Globe,
  Image,
  Plug,
  RefreshCw,
  Search,
  Server,
  SquareTerminal,
  X,
} from "lucide-react";
import type { AgentContext, AgentToolInfo, McpStatus } from "../../../types";
import { isMcpToolName } from "../../../lib/mcp-category-tools";
import { Input } from "../../ui/input";
import { Switch } from "../../ui/switch";
import { Button } from "../../ui/button";
import { EmptyState } from "../../ui/empty-state";
import { Badge } from "../../ui/badge";
import { Section } from "../Section";
import { ToolList, ToolOptionRow } from "./ToolList";
import { businessSelection, changeBusinessTools, groupBusinessTools } from "./tool-selection";

const ICONS = {
  ssh: Server,
  ssh_term: SquareTerminal,
  log_snapshot: FileSearch,
  media: Image,
  browser: Globe,
};
const MCP_KEY = ["tools", "global-mcp"] as const;
const EMPTY_TOOLS: AgentToolInfo[] = [];

export function ToolsTab({
  context,
  allowedTools,
  onChange,
}: {
  context: AgentContext;
  allowedTools: string[];
  onChange: (next: string[]) => void;
}) {
  const isChat = context === "chat";
  const client = useQueryClient();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [enabledOnly, setEnabledOnly] = useState(false);
  const enabledId = useId();
  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim().toLowerCase()), 200);
    return () => clearTimeout(timer);
  }, [input]);

  const tools = useQuery({
    queryKey: ["agent-tools", context],
    queryFn: () => invoke<AgentToolInfo[]>("aha_list_agent_tools", { context }),
  });
  const mcp = useQuery({
    queryKey: MCP_KEY,
    queryFn: () => invoke<McpStatus>("mcp_status"),
    enabled: isChat,
    staleTime: 0,
    retry: false,
  });
  const busy = tools.isFetching || (isChat && mcp.isFetching);
  function refresh() {
    void tools.refetch();
    // 自动加载复用宿主缓存，手动刷新必须重新探活。错误通过同一 query 展示。
    if (isChat)
      void client
        .fetchQuery({
          queryKey: MCP_KEY,
          staleTime: 0,
          retry: false,
          queryFn: () => invoke<McpStatus>("mcp_status", { forceRefresh: true }),
        })
        .catch(() => {
          /* useQuery.error 负责展示 */
        });
  }

  const catalog = tools.data ?? EMPTY_TOOLS;
  const { active, defaults } = useMemo(
    () => businessSelection(catalog, allowedTools),
    [catalog, allowedTools],
  );
  const groups = useMemo(
    () => groupBusinessTools(catalog, active, query, enabledOnly),
    [catalog, active, query, enabledOnly],
  );
  const toggleBusiness = useCallback(
    (name: string) => {
      onChange(changeBusinessTools(active, allowedTools, [name], !active.has(name)));
    },
    [active, allowedTools, onChange],
  );
  const hasFilters = Boolean(query) || enabledOnly;
  const selected = useMemo(() => new Set(allowedTools.filter(isMcpToolName)), [allowedTools]);
  const toggleMcp = useCallback(
    (name: string) => {
      onChange(
        selected.has(name) ? allowedTools.filter((n) => n !== name) : [...allowedTools, name],
      );
    },
    [allowedTools, onChange, selected],
  );
  const servers = mcp.data?.servers ?? [];
  const known = new Set(servers.flatMap((server) => server.tools.map((tool) => tool.exposedName)));
  const unavailable = [...selected].filter((name) => !known.has(name));
  const mcpError = mcp.error || mcp.data?.configError;
  const matchingServers = servers
    .map((server) => ({
      server,
      visible: server.tools.filter(
        (tool) =>
          (!enabledOnly || selected.has(tool.exposedName)) &&
          (!query ||
            [server.name, tool.exposedName, tool.description].some((text) =>
              text.toLowerCase().includes(query),
            )),
      ),
    }))
    .filter((group) => group.visible.length);
  return (
    <div className="@container space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 grow basis-56">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="搜索分组、工具或描述"
            aria-label="搜索工具"
            className="ps-9 text-xs"
            spellCheck={false}
          />
        </div>
        <div className="flex items-center gap-2">
          <Switch id={enabledId} checked={enabledOnly} onCheckedChange={setEnabledOnly} />
          <label htmlFor={enabledId} className="cursor-pointer text-xs text-foreground-secondary">
            仅看已启用
          </label>
        </div>
        <Button
          variant="outline"
          className="ms-auto h-control-lg text-xs"
          onClick={refresh}
          disabled={busy}
        >
          <RefreshCw
            className={busy ? "animate-spin motion-reduce:animate-none" : ""}
            aria-hidden
          />
          刷新工具
        </Button>
      </div>
      <Section
        title="业务工具"
        aside={
          tools.data && (
            <>
              <Badge variant={active.size ? "primary" : "neutral"} className="tabular-nums">
                {defaults ? "默认启用" : "已启用"} {active.size} / {catalog.length}
              </Badge>
              {!hasFilters && catalog.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ms-auto"
                  onClick={() =>
                    onChange(
                      changeBusinessTools(
                        active,
                        allowedTools,
                        catalog.map((t) => t.name),
                        active.size !== catalog.length,
                      ),
                    )
                  }
                >
                  {active.size === catalog.length ? "全部停用" : "全部启用"}
                </Button>
              )}
            </>
          )
        }
      >
        {tools.error && (
          <LoadError message={`工具目录加载失败：${String(tools.error)}`} retry={refresh} />
        )}
        {tools.isLoading && (
          <p role="status" className="text-xs text-muted-foreground">
            正在加载工具目录…
          </p>
        )}
        {tools.data &&
          (groups.length === 0 ? (
            <EmptyState
              headingLevel="h4"
              title={hasFilters ? "没有匹配的业务工具" : "暂无业务工具"}
              className="rounded-lg bg-muted/50 py-5"
            />
          ) : (
            <div className="space-y-2">
              {groups.map(({ title, hint, group, count, tools: members, visible }) => (
                <ToolList
                  key={`${group}-${hasFilters}`}
                  icon={ICONS[group]}
                  title={title}
                  hint={hint}
                  openInitially={hasFilters}
                  count={count}
                  total={members.length}
                  onToggleAll={
                    hasFilters
                      ? undefined
                      : () =>
                          onChange(
                            changeBusinessTools(
                              active,
                              allowedTools,
                              members.map((t) => t.name),
                              count !== members.length,
                            ),
                          )
                  }
                >
                  {visible.map((tool) => (
                    <ToolOptionRow
                      key={tool.name}
                      name={tool.name}
                      description={tool.description}
                      checked={active.has(tool.name)}
                      onToggle={toggleBusiness}
                    />
                  ))}
                </ToolList>
              ))}
            </div>
          ))}
      </Section>
      {isChat && (
        <Section
          title="外部 MCP 工具"
          aside={<Badge>已选 {selected.size}</Badge>}
          description="仅启用当前分类勾选的工具。在「MCP 服务器」中管理连接。"
        >
          {mcpError ? (
            <LoadError message={`MCP 清单加载失败：${String(mcpError)}`} retry={refresh} />
          ) : mcp.isLoading ? (
            <p role="status" className="text-xs text-muted-foreground">
              正在检查服务器…
            </p>
          ) : (
            <>
              {servers
                .filter((s) => s.enabled && s.state !== "healthy")
                .map((s) => (
                  <p key={s.name} role="alert" className="break-all text-xs text-warning">
                    {s.name} · {s.error || s.summary}
                  </p>
                ))}
              {matchingServers.length === 0 && (
                <EmptyState
                  headingLevel="h4"
                  title={hasFilters ? "没有匹配的 MCP 工具" : "暂无可用的 MCP 工具"}
                  className="rounded-lg bg-muted/50 py-5"
                />
              )}
              {matchingServers.map(({ server, visible }) => (
                <ToolList
                  key={`${server.name}-${hasFilters}`}
                  icon={Plug}
                  title={server.name}
                  hint={server.summary}
                  openInitially={hasFilters}
                  count={server.tools.filter((t) => selected.has(t.exposedName)).length}
                  total={server.tools.length}
                >
                  {visible.map((tool) => (
                    <ToolOptionRow
                      key={tool.exposedName}
                      name={tool.exposedName}
                      description={tool.description}
                      checked={selected.has(tool.exposedName)}
                      onToggle={toggleMcp}
                    />
                  ))}
                </ToolList>
              ))}
              {unavailable.length > 0 && (
                <div className="space-y-2 rounded-lg border border-warning/30 bg-warning/5 p-3">
                  <p className="text-xs text-foreground-secondary">
                    以下已选工具暂不可用。请检查服务器连接或工具名称，恢复后再刷新。
                  </p>
                  {unavailable.map((name) => (
                    <div key={name} className="flex items-center justify-between gap-2">
                      <code className="min-w-0 break-all font-mono text-2xs">{name}</code>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`移除 ${name}`}
                        onClick={() => toggleMcp(name)}
                      >
                        <X aria-hidden />
                        移除
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </Section>
      )}
    </div>
  );
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-destructive/5 p-3 text-xs text-destructive"
    >
      <span className="min-w-0 break-all">{message}</span>
      <Button variant="outline" size="sm" onClick={retry}>
        重试
      </Button>
    </div>
  );
}
