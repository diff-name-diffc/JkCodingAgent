import { useUIStore } from "../stores/ui-store";
import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, PlugZap, RefreshCw } from "lucide-react";
import type { McpScopeKind, McpStatus } from "../types";
import { cn } from "../lib/cn";
import { StatusPill } from "./detail/StatusPill";
import { Button } from "./ui/button";
import { Switch } from "./ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

function formatTimestamp(timestamp: number): string {
  if (!timestamp) return "未检查";
  return new Date(timestamp).toLocaleString();
}

function toolKey(serverName: string, toolName: string): string {
  return `${serverName}::${toolName}`;
}

export function McpStatusDialog({
  scope,
  status,
  checking,
  updatingServer = null,
  categoryName = null,
  onRefresh,
  onToggleServerEnabled,
  onClose,
}: {
  scope: McpScopeKind;
  status: McpStatus | null;
  checking: boolean;
  updatingServer?: string | null;
  categoryName?: string | null;
  onRefresh: () => void;
  onToggleServerEnabled?: (serverName: string, enabled: boolean) => void;
  onClose: () => void;
}) {
  const [expandedServers, setExpandedServers] = useState<Record<string, boolean>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const isGlobal = scope === "global";

  useEffect(() => {
    if (!status) return;
    const serverNames = new Set(status.servers.map((server) => server.name));
    const validToolKeys = new Set(
      status.servers.flatMap((server) =>
        server.tools.map((tool) => toolKey(server.name, tool.exposedName)),
      ),
    );
    setExpandedServers((current) =>
      Object.fromEntries(Object.entries(current).filter(([name]) => serverNames.has(name))),
    );
    setExpandedTools((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => validToolKeys.has(key))),
    );
  }, [status]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton
        className="w-[min(820px,calc(100vw-2rem))] max-h-[88dvh]"
        aria-describedby="mcp-status-description"
      >
        <DialogHeader className="pr-12">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <DialogTitle className="flex items-center gap-2 text-base">
                <PlugZap className="size-4 text-primary" aria-hidden="true" />
                {isGlobal ? "全局 MCP 状态" : "项目级 MCP 状态"}
              </DialogTitle>
              <DialogDescription id="mcp-status-description">
                {categoryName
                  ? `仅展示分类「${categoryName}」已配置的 MCP 工具；增减请到设置中心「工具」页。`
                  : isGlobal
                    ? "全局注册表对所有聊天与项目生效；配置在设置中心「MCP 服务器」页管理。"
                    : "项目配置为全局配置与 .jkcodingagent/mcp.json 合并结果。"}
              </DialogDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isGlobal && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onClose();
                    useUIStore.getState().openAppSettings({ tab: "mcp" });
                  }}
                >
                  前往设置
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={onRefresh} disabled={checking}>
                <RefreshCw
                  className={cn(checking && "animate-spin motion-reduce:animate-none")}
                  aria-hidden="true"
                />
                {checking ? "检查中…" : "重新检查"}
              </Button>
            </div>
          </div>
        </DialogHeader>

        <div className="chat-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {status ? (
            <>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-xl border border-border-subtle bg-muted/45 p-4 text-xs sm:grid-cols-2">
                {isGlobal ? (
                  <div className="flex items-baseline justify-between gap-3 sm:block">
                    <dt className="text-muted-foreground">配置来源</dt>
                    <dd className="mt-0.5 font-medium text-foreground sm:mt-0.5">
                      全局注册表（应用数据库）
                    </dd>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0">
                      <dt className="text-muted-foreground">工作区</dt>
                      <dd className="mt-0.5 break-all font-mono text-[11px] text-foreground">
                        {status.projectPath ?? "—"}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-muted-foreground">配置文件</dt>
                      <dd className="mt-0.5 break-all font-mono text-[11px] text-foreground">
                        {status.configPath ?? "—"}
                      </dd>
                    </div>
                  </>
                )}
                <div>
                  <dt className="text-muted-foreground">最近检查</dt>
                  <dd className="mt-0.5 tabular-nums text-foreground">
                    {formatTimestamp(status.checkedAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">服务健康度</dt>
                  <dd className="mt-0.5 font-medium tabular-nums text-foreground">
                    {status.healthyServerCount} / {status.enabledServerCount} 个已启用服务可用
                    {status.serverCount !== status.enabledServerCount
                      ? `（共 ${status.serverCount} 个配置）`
                      : ""}
                  </dd>
                </div>
              </dl>

              {status.configError && (
                <div
                  className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs leading-5 text-destructive"
                  role="alert"
                >
                  {status.configError}
                </div>
              )}

              {status.servers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center text-xs leading-6 text-muted-foreground">
                  {isGlobal
                    ? "还没有配置全局 MCP 服务。前往设置中心「MCP 服务器」页添加。"
                    : "当前没有配置 MCP 服务。编辑 .jkcodingagent/mcp.json 后重新检查。"}
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {status.servers.map((server) => {
                    const expanded = expandedServers[server.name] ?? false;
                    const busy = updatingServer === server.name;
                    const detailsId = `mcp-server-${server.name.replace(/[^\w-]/g, "-")}`;
                    return (
                      <li
                        key={server.name}
                        className="overflow-hidden rounded-xl border border-border-subtle bg-card"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                          <button
                            type="button"
                            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
                            onClick={() =>
                              setExpandedServers((current) => ({
                                ...current,
                                [server.name]: !expanded,
                              }))
                            }
                            aria-expanded={expanded}
                            aria-controls={detailsId}
                          >
                            <span className="text-muted-foreground" aria-hidden="true">
                              {expanded ? (
                                <ChevronDown className="size-4" />
                              ) : (
                                <ChevronRight className="size-4" />
                              )}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate text-xs font-semibold text-foreground">
                                {server.name}
                              </span>
                              <span className="mt-0.5 block text-[11px] text-muted-foreground">
                                {server.transport} · {server.toolCount} 个工具
                              </span>
                            </span>
                          </button>

                          <div className="flex flex-wrap items-center gap-2.5">
                            <StatusPill domain="mcp-server" status={server.state} />
                            {server.summary && (
                              <span
                                className="max-w-48 truncate text-[11px] text-muted-foreground"
                                title={server.summary}
                              >
                                {server.summary}
                              </span>
                            )}
                            {!isGlobal && onToggleServerEnabled && (
                              <div className="flex items-center gap-2">
                                <Switch
                                  checked={server.enabled}
                                  disabled={busy || checking}
                                  aria-label={`${server.name} ${server.enabled ? "已启用" : "已禁用"}`}
                                  onCheckedChange={(next) =>
                                    onToggleServerEnabled(server.name, next)
                                  }
                                />
                                <span className="text-xs text-foreground-secondary">
                                  {busy ? "保存中" : server.enabled ? "已启用" : "已停用"}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        {expanded && (
                          <div
                            id={detailsId}
                            className="space-y-3 border-t border-border-subtle bg-muted/25 p-3.5"
                          >
                            {server.error && (
                              <div
                                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive"
                                role="alert"
                              >
                                {server.error}
                              </div>
                            )}
                            {!server.enabled ? (
                              <p className="text-xs leading-5 text-muted-foreground">
                                当前服务已停用，不会向智能体注入工具。
                              </p>
                            ) : server.tools.length === 0 ? (
                              <p className="text-xs text-muted-foreground">
                                当前没有可展示的工具详情。
                              </p>
                            ) : (
                              <ul className="divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-subtle bg-card">
                                {server.tools.map((tool) => {
                                  const key = toolKey(server.name, tool.exposedName);
                                  const toolExpanded = expandedTools[key] ?? false;
                                  return (
                                    <li key={tool.exposedName}>
                                      <button
                                        type="button"
                                        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-ring"
                                        onClick={() =>
                                          setExpandedTools((current) => ({
                                            ...current,
                                            [key]: !toolExpanded,
                                          }))
                                        }
                                        aria-expanded={toolExpanded}
                                      >
                                        {toolExpanded ? (
                                          <ChevronDown
                                            className="size-3.5 shrink-0 text-muted-foreground"
                                            aria-hidden="true"
                                          />
                                        ) : (
                                          <ChevronRight
                                            className="size-3.5 shrink-0 text-muted-foreground"
                                            aria-hidden="true"
                                          />
                                        )}
                                        <span className="min-w-0 flex-1 break-all font-mono text-[11px] font-medium text-foreground">
                                          {tool.exposedName}
                                        </span>
                                      </button>
                                      {toolExpanded && (
                                        <div className="border-t border-border-subtle px-3 py-2.5 text-xs leading-5 text-foreground-secondary">
                                          <p>{tool.description || "无工具说明"}</p>
                                          <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                                            原始名称：{tool.name}
                                          </p>
                                        </div>
                                      )}
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          ) : (
            <div className="py-12 text-center text-xs text-muted-foreground" role="status">
              {checking ? "正在检查 MCP 状态…" : "尚未获取到 MCP 状态，点击「重新检查」。"}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
