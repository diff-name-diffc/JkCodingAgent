import { Plug, X } from "lucide-react";
import type { McpServerStatus } from "../../../types";
import { missingMcpTools } from "../../../lib/mcp-category-tools";
import { Button } from "../../ui/button";
import { EmptyState } from "../../ui/empty-state";
import { ToolList, ToolOptionRow } from "./ToolList";

export function LoadError({ message, retry }: { message: string; retry: () => void }) {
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

/**
 * 分类 MCP 工具开关列表：设置页「聊天分类」工具页与会话内 MCP 弹窗共用，
 * 保证两处读写同一份 allowedTools 时展示与勾选行为一致。
 */
export function McpToolServerList({
  servers,
  loading,
  error,
  allowedTools,
  selected,
  onChange,
  query,
  enabledOnly = false,
  expandSelected = false,
  onRetry,
}: {
  servers: McpServerStatus[];
  loading: boolean;
  error: unknown;
  allowedTools: string[];
  selected: Set<string>;
  onChange: (next: string[]) => void;
  query: string;
  enabledOnly?: boolean;
  expandSelected?: boolean;
  onRetry: () => void;
}) {
  const q = query.trim().toLowerCase();
  const hasFilters = Boolean(q) || enabledOnly;
  const unavailable = missingMcpTools(servers, selected);
  const unhealthy = servers.filter((s) => s.state !== "healthy");
  const matchingServers = servers
    .filter((s) => s.enabled && s.state === "healthy")
    .map((server) => ({
      server,
      selectedCount: server.tools.filter((t) => selected.has(t.exposedName)).length,
      visible: server.tools.filter(
        (tool) =>
          (!enabledOnly || selected.has(tool.exposedName)) &&
          (!q ||
            [server.name, tool.exposedName, tool.description].some((text) =>
              text.toLowerCase().includes(q),
            )),
      ),
    }))
    .filter((group) => group.visible.length);

  function toggleMcp(name: string) {
    onChange(selected.has(name) ? allowedTools.filter((n) => n !== name) : [...allowedTools, name]);
  }

  function toggleGroup(names: string[]) {
    const groupNames = new Set(names);
    const allSelected = names.length > 0 && names.every((name) => selected.has(name));
    if (allSelected) onChange(allowedTools.filter((name) => !groupNames.has(name)));
    else onChange([...allowedTools, ...names.filter((name) => !selected.has(name))]);
  }

  if (error) {
    return <LoadError message={`MCP 清单加载失败：${String(error)}`} retry={onRetry} />;
  }
  if (loading) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        正在检查服务器…
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      {unhealthy.length > 0 && (
        <div className="space-y-1 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs leading-5">
          <p className="font-medium text-warning">
            以下服务器未就绪，恢复连接并刷新后才能勾选工具：
          </p>
          {unhealthy.map((s) => (
            <p key={s.name} className="break-words text-foreground-secondary">
              <span className="font-medium text-foreground">{s.name}</span>
              {" · "}
              {s.enabled ? s.error || s.summary : "已在全局 MCP 设置中停用"}
            </p>
          ))}
        </div>
      )}
      {matchingServers.length === 0 && (
        <EmptyState
          headingLevel="h4"
          title={
            hasFilters
              ? "没有匹配的 MCP 工具"
              : unhealthy.length > 0
                ? "暂无健康的 MCP 服务器可勾选"
                : "暂无可用的 MCP 工具"
          }
          description={
            hasFilters
              ? undefined
              : "可在「管理全局服务器」中添加或启用服务器，或点击「重新检查」刷新连接状态。"
          }
          className="rounded-lg bg-muted/50 py-5"
        />
      )}
      {matchingServers.map(({ server, visible, selectedCount }) => (
        <ToolList
          key={`${server.name}-${hasFilters}`}
          icon={Plug}
          title={server.name}
          hint={server.summary}
          openInitially={hasFilters || (expandSelected && selectedCount > 0)}
          count={selectedCount}
          total={server.tools.length}
          onToggleAll={
            hasFilters ? undefined : () => toggleGroup(server.tools.map((t) => t.exposedName))
          }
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
    </div>
  );
}
