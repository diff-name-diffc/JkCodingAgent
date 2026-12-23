import type { ReactNode } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import type { McpServerConfig } from "../../../types";
import { cn } from "../../../lib/cn";
import { FieldLabel } from "../FieldLabel";
import {
  parseKeyValueLines,
  parseLines,
  TRANSPORT_LABELS,
  type McpEntry,
  type TransportKind,
} from "./mcp-config";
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
  const { name, server } = entry;
  const enabled = server.enabled ?? true;
  const label = name.trim() || "未命名服务器";
  const transport = (server.transport ?? "stdio") as TransportKind;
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
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
          <Badge variant="outline">{TRANSPORT_LABELS[transport] ?? transport}</Badge>
          {!enabled && (
            <span className="text-[11px] text-muted-foreground max-sm:hidden">已停用</span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-2">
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
          服务器名称重复：同名条目保存时只会保留最后一个。
        </p>
      )}

      {expanded && (
        <div className="space-y-4 border-t border-border-subtle p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
              tip="本地进程通过 stdin/stdout 通信；HTTP 与 Unix socket 适用于常驻服务。"
            >
              <Select
                value={transport}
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
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                  tip="全局服务器必须使用绝对路径；相对路径仅项目级 mcp.json 可用。"
                >
                  <Input
                    className="font-mono"
                    value={server.cwd ?? ""}
                    spellCheck={false}
                    placeholder="/absolute/path"
                    onChange={(event) =>
                      updateServer((draft) => ({ ...draft, cwd: event.target.value }))
                    }
                  />
                </Field>
              </div>
              <Field label="参数" tip="每行一个参数，按顺序传递给启动命令。">
                <Textarea
                  className="font-mono"
                  rows={3}
                  spellCheck={false}
                  value={(server.args ?? []).join("\n")}
                  placeholder={"-y\nsome-mcp-server"}
                  onChange={(event) =>
                    updateServer((draft) => ({ ...draft, args: parseLines(event.target.value) }))
                  }
                />
              </Field>
              <Field label="环境变量" tip="每行一条 KEY=VALUE。">
                <Textarea
                  className="font-mono"
                  rows={2}
                  spellCheck={false}
                  value={Object.entries(server.env ?? {})
                    .map(([k, v]) => `${k}=${v}`)
                    .join("\n")}
                  placeholder={"API_TOKEN=xxx"}
                  onChange={(event) =>
                    updateServer((draft) => ({
                      ...draft,
                      env: parseKeyValueLines(event.target.value, /^([^=]+)=/),
                    }))
                  }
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
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
              <Field label="HTTP 基础地址（可选）" tip="部分实现需要显式给出基础 URL。">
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
                value={Object.entries(server.headers ?? {})
                  .map(([k, v]) => `${k}: ${v}`)
                  .join("\n")}
                placeholder={"Authorization: Bearer xxx"}
                onChange={(event) =>
                  updateServer((draft) => ({
                    ...draft,
                    headers: parseKeyValueLines(event.target.value, /^([^:]+):\s*/),
                  }))
                }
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
