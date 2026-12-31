import { useMemo, useState } from "react";
import { ChevronRight, Plug, RefreshCw } from "lucide-react";
import type { McpServerStatus, McpStatus } from "../types";
import { useUIStore } from "../stores/ui-store";
import { extractMcpToolNames } from "../lib/mcp-category-tools";
import { StatusPill } from "./detail/StatusPill";
import { ConnectionCard } from "./settings/ConnectionCard";
import { SaveStatusIndicator } from "./settings/SaveStatusIndicator";
import { useAhaSettings } from "./settings/use-aha-settings";
import { McpToolServerList } from "./settings/tools/McpToolServerList";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { EmptyState } from "./ui/empty-state";
import { SearchField } from "./ui/search-field";

interface Connection {
  status: (McpStatus & { unavailable?: string[] }) | null;
  checking: boolean;
  loading?: boolean;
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
  categoryId,
  categoryAllowedTools,
  onCategoryAllowedToolsChange,
  onClose,
}: {
  connection: Connection;
  categoryName?: string;
  categoryId?: string;
  categoryAllowedTools?: string[];
  onCategoryAllowedToolsChange?: (next: string[]) => void;
  onClose: () => void;
}) {
  const { status, checking, saving, error, refresh } = connection;
  const project = !!connection.setServerEnabled;
  const canConfigureCategory =
    !project && categoryAllowedTools !== undefined && Boolean(onCategoryAllowedToolsChange);
  const [toolQuery, setToolQuery] = useState("");
  const { setActiveChatCategoryId } = useAhaSettings();
  const allowedTools = useMemo(() => categoryAllowedTools ?? [], [categoryAllowedTools]);
  const selected = useMemo(() => extractMcpToolNames(allowedTools), [allowedTools]);
  const unavailable = status?.unavailable ?? [];

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        showCloseButton
        size={canConfigureCategory ? "xl" : "lg"}
        aria-describedby="mcp-status-description"
      >
        <DialogHeader className="pr-14">
          <DialogTitle>
            {canConfigureCategory ? "MCP 工具与连接" : project ? "项目 MCP 连接" : "聊天 MCP 连接"}
          </DialogTitle>
          <DialogDescription id="mcp-status-description" className="break-all">
            {canConfigureCategory ? (
              `下方开关直接配置「${categoryName ?? "当前"}」分类使用的 MCP 工具，与「设置 → 工具 → 聊天分类」修改的是同一份配置，自动保存。`
            ) : project ? (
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

        {canConfigureCategory ? (
          <>
            <div className="shrink-0 space-y-3 px-4 pt-4 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 text-xs leading-5" role="status">
                  <p className="font-medium text-foreground">
                    本分类已勾选 {selected.size} 个 MCP 工具
                    <span className="font-normal text-muted-foreground">
                      {" · "}服务器可用 {status?.healthyServerCount ?? 0} /{" "}
                      {status?.enabledServerCount ?? 0}
                    </span>
                  </p>
                  <p className="text-muted-foreground">
                    {status?.checkedAt
                      ? `最近检查：${new Date(status.checkedAt).toLocaleTimeString()}`
                      : "尚未检查连接"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SaveStatusIndicator />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving || checking}
                    onClick={refresh}
                  >
                    <RefreshCw
                      className={
                        checking ? "motion-safe:animate-spin motion-reduce:animate-none" : undefined
                      }
                      aria-hidden
                    />
                    {checking ? "检查中…" : "重新检查"}
                  </Button>
                </div>
              </div>
              <SearchField
                value={toolQuery}
                onChange={setToolQuery}
                placeholder="搜索服务器或 MCP 工具"
                aria-label="搜索 MCP 工具"
              />
            </div>
            <div className="chat-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
              <McpToolServerList
                servers={status?.servers ?? []}
                loading={connection.loading ?? (!status && checking)}
                error={error || status?.configError}
                allowedTools={allowedTools}
                selected={selected}
                onChange={(next) => onCategoryAllowedToolsChange?.(next)}
                query={toolQuery}
                expandSelected
                onRetry={refresh}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                className="me-auto"
                onClick={() => {
                  onClose();
                  useUIStore.getState().openAppSettings({ tab: "mcp" });
                }}
              >
                管理全局服务器
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (categoryId) setActiveChatCategoryId(categoryId);
                  onClose();
                  useUIStore.getState().openAppSettings({ tab: "tools", scope: "chat" });
                }}
              >
                完整分类工具设置
              </Button>
            </DialogFooter>
          </>
        ) : (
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
                  className={
                    checking ? "motion-safe:animate-spin motion-reduce:animate-none" : undefined
                  }
                  aria-hidden="true"
                />
                {checking ? "检查中…" : "重新检查"}
              </Button>
            </div>
            {error || status?.configError ? (
              <p role="alert" className="break-all text-xs text-destructive">
                {String(error || status?.configError)}
              </p>
            ) : null}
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
            {!error &&
              !status?.configError &&
              !checking &&
              !unavailable.length &&
              !status?.servers.length && (
                <EmptyState
                  icon={<Plug />}
                  title="暂无 MCP 服务"
                  description="添加全局服务器，或在项目的 .jkcodingagent/mcp.json 中配置。"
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
        )}
      </DialogContent>
    </Dialog>
  );
}
