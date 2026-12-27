import { useState } from "react";
import { ChevronRight, Plug, RefreshCw } from "lucide-react";
import type { McpServerStatus, McpStatus } from "../types";
import { useUIStore } from "../stores/ui-store";
import { StatusPill } from "./detail/StatusPill";
import { ConnectionCard } from "./settings/ConnectionCard";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { EmptyState } from "./ui/empty-state";

interface Connection {
  status: (McpStatus & { unavailable?: string[] }) | null;
  checking: boolean;
  error: unknown;
  refresh: () => void;
  saving?: boolean;
  setServerEnabled?: (name: string, enabled: boolean) => void;
}

function Server({ server, connection }: { server: McpServerStatus; connection: Connection }) {
  const [expanded, setExpanded] = useState(false);
  const { setServerEnabled, saving, checking } = connection;
  const { name, transport, tools, enabled, state, summary, error } = server;
  return (
    <ConnectionCard
      name={name}
      label={`MCP 服务器 ${name}`}
      summary={`${transport} · ${tools.length} 个工具`}
      status={<StatusPill domain="mcp-server" status={state} />}
      expanded={expanded}
      onToggleExpand={() => setExpanded(!expanded)}
      enabled={enabled}
      disabled={saving || checking}
      onEnable={setServerEnabled && ((next) => setServerEnabled(name, next))}
    >
      {expanded && (
        <div className="space-y-2 border-t border-border-subtle px-3 py-2 text-xs">
          {error ? (
            <p className="break-all text-destructive" role="alert">
              {error}
            </p>
          ) : (
            <p className="break-all text-muted-foreground">
              {enabled ? summary : "已停用，智能体不会收到此服务的工具。"}
            </p>
          )}
          {enabled &&
            tools.map((tool) => (
              <details key={tool.exposedName} className="group">
                <summary className="flex min-h-control-md cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-control-touch [&::-webkit-details-marker]:hidden">
                  <ChevronRight
                    aria-hidden
                    className="size-icon-sm shrink-0 text-muted-foreground group-open:rotate-90"
                  />
                  <code className="break-all font-mono">{tool.exposedName}</code>
                </summary>
                <div className="space-y-1 break-words rounded-md bg-muted px-3 py-2 leading-5">
                  <p>{tool.description || "暂无工具说明"}</p>
                  <p className="break-all text-muted-foreground">原始名称 {tool.name}</p>
                </div>
              </details>
            ))}
        </div>
      )}
    </ConnectionCard>
  );
}

export function McpStatusDialog({
  connection,
  categoryName,
  onClose,
}: {
  connection: Connection;
  categoryName?: string;
  onClose: () => void;
}) {
  const { status, checking, saving, error, refresh } = connection;
  const project = !!connection.setServerEnabled;
  const failure = error ? String(error) : status?.configError;
  const unavailable = status?.unavailable ?? [];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent showCloseButton size="lg" aria-describedby="mcp-status-description">
        <DialogHeader className="pr-14">
          <DialogTitle>{project ? "项目 MCP 连接" : "聊天 MCP 连接"}</DialogTitle>
          <DialogDescription id="mcp-status-description" className="break-all">
            {project ? (
              <span title={status?.configPath}>
                合并全局和项目服务。启停状态只保存在本机，项目配置文件保持原样。
              </span>
            ) : categoryName ? (
              `只显示「${categoryName}」已选的工具。`
            ) : (
              "只显示当前对话已选的工具。"
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="chat-scroll min-h-0 space-y-3 overflow-y-auto p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 grow basis-32 space-y-1 text-xs" role="status">
              {status && (
                <p className="font-medium">
                  可用服务 {status.healthyServerCount} / {status.enabledServerCount}
                </p>
              )}
              <p className="text-muted-foreground">
                {status?.checkedAt ? new Date(status.checkedAt).toLocaleString() : "尚未检查"}
              </p>
            </div>
            <Button variant="outline" size="sm" disabled={saving || checking} onClick={refresh}>
              <RefreshCw
                aria-hidden
                className={checking ? "motion-safe:animate-spin" : undefined}
              />
              {checking ? "检查中…" : "重新检查"}
            </Button>
          </div>
          {failure && (
            <p role="alert" className="break-all text-xs text-destructive">
              {failure}
            </p>
          )}
          {unavailable.length > 0 && (
            <div
              className="space-y-1 break-all rounded-md bg-warning/10 p-3 text-xs text-warning"
              role="alert"
            >
              <p>已选工具当前不可用</p>
              {unavailable.map((name) => (
                <code className="block" key={name}>
                  {name}
                </code>
              ))}
            </div>
          )}
          {status?.servers.map((server) => (
            <Server key={server.name} server={server} connection={connection} />
          ))}
          {!failure && !checking && !unavailable.length && !status?.servers.length && (
            <EmptyState
              icon={<Plug />}
              title="暂无 MCP 服务"
              description={
                project
                  ? "添加全局服务器，或在项目的 .jkcodingagent/mcp.json 中配置。"
                  : "在设置中添加服务器，再为当前聊天分类选择工具。"
              }
            />
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => {
              onClose();
              useUIStore.getState().openAppSettings({ tab: "mcp" });
            }}
          >
            管理全局服务器
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
