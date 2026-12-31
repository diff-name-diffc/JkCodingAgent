import { useCallback, useId, useMemo, useState } from "react";
import { useToolCatalog } from "../../../hooks/use-tool-catalog";
import { useMcpStatus } from "../../../hooks/use-mcp-status";
import { useDebouncedValue } from "../../../hooks/use-debounced-value";
import { FileSearch, Globe, Image, RefreshCw, Server, SquareTerminal } from "lucide-react";
import type { AgentContext, AgentToolInfo } from "../../../types";
import { extractMcpToolNames } from "../../../lib/mcp-category-tools";
import { SearchField } from "../../ui/search-field";
import { Switch } from "../../ui/switch";
import { Button } from "../../ui/button";
import { EmptyState } from "../../ui/empty-state";
import { Badge } from "../../ui/badge";
import { Section } from "../Section";
import { LoadError, McpToolServerList } from "./McpToolServerList";
import { ToolList, ToolOptionRow } from "./ToolList";
import { businessSelection, changeBusinessTools, groupBusinessTools } from "./tool-selection";

const ICONS = {
  ssh: Server,
  ssh_term: SquareTerminal,
  log_snapshot: FileSearch,
  media: Image,
  browser: Globe,
};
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
  const [input, setInput] = useState("");
  const query = useDebouncedValue(input.trim().toLowerCase());
  const [enabledOnly, setEnabledOnly] = useState(false);
  const enabledId = useId();
  const tools = useToolCatalog();
  const mcp = useMcpStatus(isChat);
  const busy = tools.isFetching || (isChat && mcp.checking);
  function refresh() {
    void tools.refetch();
    if (isChat) void mcp.refresh();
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
  const selected = useMemo(() => extractMcpToolNames(allowedTools), [allowedTools]);
  const servers = mcp.status?.servers ?? [];
  return (
    <div className="@container space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 grow basis-56">
          <SearchField
            value={input}
            onChange={setInput}
            aria-label="搜索工具"
            placeholder="搜索分组、工具或描述"
          />
        </div>
        <div className="flex items-center gap-2">
          <Switch id={enabledId} checked={enabledOnly} onCheckedChange={setEnabledOnly} />
          <label htmlFor={enabledId} className="cursor-pointer text-xs text-foreground-secondary">
            仅看已启用
          </label>
        </div>
        <Button variant="outline" className="ms-auto text-xs" onClick={refresh} disabled={busy}>
          <RefreshCw
            className={busy ? "motion-safe:animate-spin motion-reduce:animate-none" : ""}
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
          description="仅启用当前分类勾选的工具。在「MCP 服务器」中管理连接，或在会话顶部的 MCP 面板直接勾选。"
        >
          <McpToolServerList
            servers={servers}
            loading={mcp.loading}
            error={mcp.error || mcp.status?.configError}
            allowedTools={allowedTools}
            selected={selected}
            onChange={onChange}
            query={query}
            enabledOnly={enabledOnly}
            onRetry={refresh}
          />
        </Section>
      )}
    </div>
  );
}
