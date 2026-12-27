import type { ReactNode } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import type { McpServerConfig } from "../../../types";
import { cn } from "../../../lib/cn";
import { FieldLabel } from "../FieldLabel";
import { TRANSPORT_LABELS, transportKind, type McpEntry, type TransportKind } from "./mcp-config";
import { Textarea } from "../../ui/textarea";
import { Input } from "../../ui/input";
import { Button } from "../../ui/button";
import { Badge } from "../../ui/badge";
import { Switch } from "../../ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";

export function McpServerCard({
  entry,
  expanded,
  duplicateName,
  onToggleExpand,
  onUpdate,
  onRemove,
}: {
  entry: McpEntry;
  expanded: boolean;
  duplicateName: boolean;
  onToggleExpand: () => void;
  onUpdate: (updater: (entry: McpEntry) => McpEntry) => void;
  onRemove: () => void;
}) {
  const { name, server, drafts } = entry;
  const changeLines = (key: "args" | "env" | "headers", text: string) =>
    onUpdate((prev) => ({ ...prev, drafts: { ...prev.drafts, [key]: text } }));
  const enabled = server.enabled ?? true;
  const label = name.trim() || "未命名服务器";
  const transport = transportKind(server);
  const updateServer = (updater: (server: McpServerConfig) => McpServerConfig) =>
    onUpdate((prev) => ({ ...prev, server: updater(prev.server) }));

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-border-subtle bg-card transition-colors",
        !enabled && "bg-muted/25",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        <button
          type="button"
          className="flex min-w-32 grow basis-40 items-center gap-2.5 rounded-md py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={onToggleExpand}
          aria-expanded={expanded}
        >
          <ChevronDown
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
              !expanded && "-rotate-90",
            )}
            aria-hidden="true"
          />
          <span
            className="min-w-0 truncate font-mono text-xs font-semibold text-foreground"
            title={label}
          >
            {label}
          </span>
        </button>

        <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
          <Badge variant="outline">
            {transport ? TRANSPORT_LABELS[transport] : "未知传输方式"}
          </Badge>
          {!enabled && <span className="text-2xs text-muted-foreground">已停用</span>}
          <Switch
            checked={enabled}
            aria-label={enabled ? `停用 MCP 服务器 ${label}` : `启用 MCP 服务器 ${label}`}
            title={enabled ? "已启用" : "已停用"}
            onCheckedChange={(next) => updateServer((draft) => ({ ...draft, enabled: next }))}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            aria-label={`删除 MCP 服务器 ${label}`}
            title="删除服务器"
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </div>

      {duplicateName && (
        <p
          role="alert"
          className="border-t border-destructive/20 bg-destructive/5 px-3.5 py-2 text-xs leading-5 text-destructive"
        >
          服务器名称重复，请修改名称后再保存。
        </p>
      )}

      {expanded && (
        <div className="space-y-4 border-t border-border-subtle p-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field
              label="名称"
              tip="工具将暴露为 mcp__<名称>__<工具名>；项目可用同名服务器覆盖此条目。"
            >
              <Input
                className="font-mono"
                value={name}
                spellCheck={false}
                aria-label="服务器名称"
                onChange={(event) => onUpdate((prev) => ({ ...prev, name: event.target.value }))}
              />
            </Field>

            <Field
              label="传输方式"
              tip="本地进程通过标准输入输出通信。内核支持 stdio 和 HTTP，Unix socket 仅可供宿主检查连接。"
            >
              <Select
                value={transport ?? ""}
                onValueChange={(value) =>
                  updateServer((draft) => ({
                    ...draft,
                    transport: value as TransportKind,
                  }))
                }
              >
                <SelectTrigger aria-label="传输方式" className="font-mono text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(TRANSPORT_LABELS).map(([value, optionLabel]) => (
                    <SelectItem key={value} value={value} className="font-mono text-xs">
                      {optionLabel}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          {transport === "stdio" && (
            <>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Field label="启动命令">
                  <Input
                    className="font-mono"
                    value={server.command ?? ""}
                    spellCheck={false}
                    placeholder="例如 npx"
                    onChange={(event) =>
                      updateServer((draft) => ({ ...draft, command: event.target.value }))
                    }
                  />
                </Field>
                <Field
                  label="工作目录（可选）"
                  tip="建议留空。内核启动时使用会话工作目录，指定其他路径会导致无法启动。"
                >
                  <Input
                    className="font-mono"
                    value={server.cwd ?? ""}
                    spellCheck={false}
                    placeholder="/absolute/path"
                    onChange={(event) =>
                      updateServer((draft) => ({ ...draft, cwd: event.target.value || undefined }))
                    }
                  />
                </Field>
              </div>
              <Field label="参数" tip="每行一个参数，按顺序传递给启动命令。">
                <Textarea
                  className="font-mono"
                  rows={3}
                  spellCheck={false}
                  value={drafts?.args ?? (server.args ?? []).join("\n")}
                  placeholder={"-y\nsome-mcp-server"}
                  onChange={(event) => changeLines("args", event.target.value)}
                />
              </Field>
              <Field label="环境变量" tip="每行一条 KEY=VALUE。">
                <Textarea
                  className="font-mono"
                  rows={2}
                  spellCheck={false}
                  value={
                    drafts?.env ??
                    Object.entries(server.env ?? {})
                      .map(([k, v]) => `${k}=${v}`)
                      .join("\n")
                  }
                  placeholder={"API_TOKEN=xxx"}
                  onChange={(event) => changeLines("env", event.target.value)}
                />
              </Field>
            </>
          )}

          {transport === "streamable_http" && (
            <Field label="服务地址">
              <Input
                className="font-mono"
                value={server.url ?? ""}
                spellCheck={false}
                placeholder="http://127.0.0.1:3331/mcp"
                onChange={(event) =>
                  updateServer((draft) => ({ ...draft, url: event.target.value }))
                }
              />
            </Field>
          )}

          {transport === "unix_socket_http" && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <p role="alert" className="col-span-full text-xs leading-5 text-warning">
                内核不支持 Unix socket。请改用 HTTP 或 stdio，或停用此服务器，以免会话启动失败。
              </p>
              <Field label="Socket 路径">
                <Input
                  className="font-mono"
                  value={server.socketPath ?? ""}
                  spellCheck={false}
                  placeholder="/tmp/mcp.sock"
                  onChange={(event) =>
                    updateServer((draft) => ({ ...draft, socketPath: event.target.value }))
                  }
                />
              </Field>
              <Field label="HTTP 基础地址" tip="仅供宿主连通性检查，内核不支持 Unix Socket。">
                <Input
                  className="font-mono"
                  value={server.url ?? ""}
                  spellCheck={false}
                  onChange={(event) =>
                    updateServer((draft) => ({ ...draft, url: event.target.value }))
                  }
                />
              </Field>
            </div>
          )}

          {transport !== "stdio" && (
            <Field label="请求头" tip="每行一条 Header: Value，常用于鉴权。">
              <Textarea
                className="font-mono"
                rows={2}
                spellCheck={false}
                value={
                  drafts?.headers ??
                  Object.entries(server.headers ?? {})
                    .map(([k, v]) => `${k}: ${v}`)
                    .join("\n")
                }
                placeholder={"Authorization: Bearer xxx"}
                onChange={(event) => changeLines("headers", event.target.value)}
              />
            </Field>
          )}

          <Field label="启动超时（秒，可选）" tip="默认 30 秒。">
            <Input
              type="number"
              min={1}
              max={300}
              className="sm:max-w-48"
              value={server.startupTimeoutSeconds ?? ""}
              onChange={(event) =>
                updateServer((draft) => ({
                  ...draft,
                  startupTimeoutSeconds: event.target.value
                    ? Number(event.target.value)
                    : undefined,
                }))
              }
            />
          </Field>
        </div>
      )}
    </div>
  );
}

function Field({ label, tip, children }: { label: string; tip?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <FieldLabel label={label} tip={tip} />
      {children}
    </div>
  );
}
