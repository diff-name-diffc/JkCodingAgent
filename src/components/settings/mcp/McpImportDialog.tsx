import { useMemo, useState, type FormEvent } from "react";
import { Field } from "../FieldLabel";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { Switch } from "../../ui/switch";
import { Textarea } from "../../ui/textarea";
import { nextServerName, parseMcpImport, suggestMcpImportName, type McpEntry } from "./mcp-config";

const EXAMPLE_PLACEHOLDER = `{
  "mcpServers": {
    "surge": {
      "type": "http",
      "url": "http://127.0.0.1:8365/v1/mcp",
      "headers": {
        "X-Key": "your-key"
      }
    }
  }
}`;

export function McpImportDialog({
  existingEntries,
  onClose,
  onImport,
}: {
  existingEntries: McpEntry[];
  onClose: () => void;
  onImport: (entries: McpEntry[], overwrite: boolean) => void;
}) {
  const [text, setText] = useState("");
  const [name, setName] = useState(() => nextServerName(existingEntries));
  const [nameTouched, setNameTouched] = useState(false);
  const [overwrite, setOverwrite] = useState(false);

  const parsed = useMemo(
    () =>
      parseMcpImport(text, {
        name,
        existingNames: existingEntries.map((entry) => entry.name),
        overwrite,
      }),
    [text, name, existingEntries, overwrite],
  );
  const visibleError = text.trim() ? parsed.error : null;

  function handleTextChange(next: string) {
    setText(next);
    if (!nameTouched) {
      const suggested = suggestMcpImportName(next);
      if (suggested) setName(suggested);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!parsed.entries) return;
    onImport(parsed.entries, overwrite);
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent size="lg" showCloseButton dismissible={false} aria-describedby={undefined}>
        <DialogHeader className="pr-14">
          <DialogTitle>从 JSON 导入 MCP 服务器</DialogTitle>
          <DialogDescription>
            支持 mcpServers
            包装或单个服务器配置对象。加入列表前会检查名称、传输方式、地址与请求头格式；HTTP
            配置可通过 headers 携带自定义请求头。
          </DialogDescription>
        </DialogHeader>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
          <div className="chat-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <Field label="JSON 配置">
              <Textarea
                aria-label="MCP 导入 JSON"
                value={text}
                rows={10}
                spellCheck={false}
                placeholder={EXAMPLE_PLACEHOLDER}
                onChange={(event) => handleTextChange(event.target.value)}
                className="font-mono text-xs leading-5"
              />
            </Field>
            <Field
              label="服务器名称"
              tip="粘贴 mcpServers 单条目时自动填入键名；也可直接粘贴不含外层的配置对象，用此名称添加。"
            >
              <Input
                aria-label="导入服务器名称"
                className="font-mono"
                value={name}
                spellCheck={false}
                onChange={(event) => {
                  setNameTouched(true);
                  setName(event.target.value);
                }}
              />
            </Field>

            {visibleError && (
              <p
                role="alert"
                className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive"
              >
                {visibleError}
              </p>
            )}

            {text.trim() && parsed.entries && (
              <div
                data-mcp-import-preview
                className="space-y-1.5 rounded-lg border border-border-subtle bg-card/60 px-3 py-2.5"
              >
                <p className="text-xs font-medium text-foreground">
                  检查通过，将{overwrite ? "按需覆盖并" : ""}添加 {parsed.entries.length} 个服务器
                </p>
                {parsed.entries.map((entry) => {
                  const headersCount = Object.keys(entry.server.headers ?? {}).length;
                  const detail = entry.server.url ?? entry.server.command ?? "";
                  return (
                    <div
                      key={entry.name}
                      className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground"
                    >
                      <span className="font-mono font-medium text-foreground">{entry.name}</span>
                      <span className="max-w-full truncate font-mono" title={detail}>
                        {detail}
                      </span>
                      <span>
                        {entry.server.transport === "streamable_http"
                          ? `HTTP · 自定义请求头 ${headersCount} 个`
                          : "stdio"}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle px-3 py-2.5">
              <span className="min-w-0 text-xs leading-5 text-foreground">
                覆盖同名服务器
                <span className="block text-muted-foreground">关闭时同名配置会被拦截</span>
              </span>
              <Switch
                checked={overwrite}
                onCheckedChange={setOverwrite}
                aria-label="覆盖同名服务器"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={!parsed.entries}>
              添加到列表
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
