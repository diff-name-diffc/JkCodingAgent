import { useCallback, useEffect, useState } from "react";
import type { KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Plug, Plus, RefreshCw } from "lucide-react";
import type { McpConfig } from "../../../types";
import { cn } from "../../../lib/cn";
import { ConfirmDialog } from "../ConfirmDialog";
import { EmptyState } from "../../ui/empty-state";
import { Section } from "../Section";
import { useAutoSaveSource } from "../use-auto-save-source";
import { McpServerCard } from "./McpServerCard";
import {
  EMPTY_SERVER,
  nextServerName,
  parseConfigText,
  serializeConfig,
  toConfig,
  toEntries,
  type EditorMode,
  type McpEntry,
} from "./mcp-config";
import { Textarea } from "../../ui/textarea";
import { Button } from "../../ui/button";

/**
 * 设置弹窗的「MCP 服务器」页：全局 MCP 注册表编辑器。
 * 支持表单与 JSON 两种编辑模式，共享同一份条目状态与自动保存管线。
 */
export function McpServersPage() {
  const [entries, setEntries] = useState<McpEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | null>(null);
  const [mode, setMode] = useState<EditorMode>("form");
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);

  const loadConfig = useCallback(async (): Promise<McpConfig | null> => {
    setLoading(true);
    setLoadError(null);
    try {
      const config = await invoke<McpConfig>("mcp_global_config_get");
      setEntries(toEntries(config));
      return config;
    } catch (err) {
      setLoadError(String(err));
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const {
    scheduleSave,
    flush,
    cancelPending,
    error: saveError,
  } = useAutoSaveSource({
    id: "mcp-servers",
    read: () => entries,
    save: async (next) => {
      const saved = await invoke<McpConfig>("mcp_global_config_save", {
        config: toConfig(next),
      });
      setEntries(toEntries(saved));
    },
  });

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  function updateEntry(index: number, updater: (entry: McpEntry) => McpEntry) {
    setEntries((prev) => prev.map((entry, i) => (i === index ? updater(entry) : entry)));
    scheduleSave();
  }

  function toggleExpand(index: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function addServer() {
    const newIndex = entries.length;
    setEntries((prev) => [
      ...prev,
      { name: nextServerName(prev), server: { ...EMPTY_SERVER, args: [], env: {} } },
    ]);
    setExpanded((prev) => new Set(prev).add(newIndex));
    scheduleSave();
  }

  function removeServer(index: number) {
    setEntries((prev) => prev.filter((_, i) => i !== index));
    setExpanded((prev) => {
      const next = new Set<number>();
      for (const i of prev) {
        if (i < index) next.add(i);
        else if (i > index) next.add(i - 1);
      }
      return next;
    });
    scheduleSave();
  }

  const pendingDelete = pendingDeleteIndex !== null ? entries[pendingDeleteIndex] : undefined;

  /** 表单 → JSON：先把未落盘的表单编辑保存出去，再序列化当前条目。 */
  function switchToJson() {
    if (mode === "json") return;
    void flush();
    setJsonText(serializeConfig(toConfig(entries)));
    setJsonError(null);
    setMode("json");
  }

  /** JSON → 表单：JSON 无效时留在原模式并报错，避免带着歧义状态切换。 */
  function switchToForm() {
    if (mode === "form") return;
    const parsed = parseConfigText(jsonText);
    if (!parsed.config) {
      setJsonError(parsed.error);
      return;
    }
    setEntries(toEntries(parsed.config));
    setJsonError(null);
    setMode("form");
    scheduleSave();
  }

  function handleJsonChange(text: string) {
    setJsonText(text);
    const parsed = parseConfigText(text);
    if (parsed.config) {
      setJsonError(null);
      setEntries(toEntries(parsed.config));
      scheduleSave();
    } else {
      setJsonError(parsed.error);
      cancelPending();
    }
  }

  /** 选中多行时 Tab 缩进行首；单行光标不拦截 Tab，保留键盘焦点顺序。 */
  function handleJsonKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Tab" || event.shiftKey) return;
    const target = event.currentTarget;
    if (target.selectionStart === target.selectionEnd) return;
    event.preventDefault();
    const lineStart = target.value.lastIndexOf("\n", target.selectionStart - 1) + 1;
    target.setRangeText("  ", lineStart, lineStart, "preserve");
    handleJsonChange(target.value);
  }

  async function refreshForMode() {
    const config = await loadConfig();
    if (config && mode === "json") {
      setJsonText(serializeConfig(config));
      setJsonError(null);
    }
  }

  return (
    <div className="space-y-6">
      <Section
        id="mcp-servers"
        title="全局 MCP 注册表"
        description="这里的服务器对所有聊天会话与项目生效。项目可在自身 .jkcodingagent/mcp.json 中定义同名服务器覆盖全局条目；全局服务器 cwd 必须使用绝对路径。"
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="编辑模式"
              className="inline-flex items-center rounded-lg border border-border-subtle bg-muted p-0.5"
            >
              {(
                [
                  { key: "form", label: "表单" },
                  { key: "json", label: "JSON" },
                ] as const
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={mode === option.key}
                  className={cn(
                    "h-7 rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                    mode === option.key
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={option.key === "form" ? switchToForm : switchToJson}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refreshForMode()}
                disabled={loading}
              >
                <RefreshCw
                  className={cn(loading && "animate-spin motion-reduce:animate-none")}
                  aria-hidden="true"
                />
                刷新
              </Button>
              {mode === "form" && (
                <Button type="button" size="sm" onClick={addServer}>
                  <Plus aria-hidden="true" />
                  添加服务器
                </Button>
              )}
            </div>
          </div>

          {loadError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              <span className="min-w-0 break-words">加载 MCP 配置失败：{loadError}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refreshForMode()}
                disabled={loading}
              >
                重试
              </Button>
            </div>
          )}
          {saveError && (
            <p
              role="alert"
              className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs leading-5 text-destructive"
            >
              保存失败：{saveError.message}
            </p>
          )}

          {loading && entries.length === 0 ? (
            <div
              className="rounded-xl border border-border-subtle bg-card py-10 text-center text-xs text-muted-foreground"
              role="status"
            >
              正在加载 MCP 配置…
            </div>
          ) : mode === "json" ? (
            <div className="space-y-2">
              <Textarea
                aria-label="MCP JSON 配置"
                aria-invalid={Boolean(jsonError)}
                className="min-h-[300px] resize-y font-mono text-xs"
                value={jsonText}
                spellCheck={false}
                placeholder={
                  '{\n  "mcpServers": {\n    "my-server": {\n      "transport": "stdio",\n      "command": "npx",\n      "args": ["-y", "some-mcp-server"]\n    }\n  }\n}'
                }
                onChange={(event) => handleJsonChange(event.target.value)}
                onKeyDown={handleJsonKeyDown}
              />
              {jsonError ? (
                <p role="alert" className="text-xs leading-5 text-destructive">
                  {jsonError}
                </p>
              ) : (
                <p className="text-xs leading-5 text-muted-foreground">
                  形状与项目级 .jkcodingagent/mcp.json 相同；JSON
                  有效时自动保存，无效时保留上一份有效配置。选中多行按 Tab 缩进，单行光标按 Tab
                  切换焦点。
                </p>
              )}
            </div>
          ) : entries.length === 0 ? (
            <EmptyState
              className="rounded-xl border border-dashed border-border-subtle bg-card/60 py-8"
              icon={<Plug />}
              title="还没有全局 MCP 服务器"
              headingLevel="h4"
              action={
                <Button type="button" size="sm" onClick={addServer}>
                  添加服务器
                </Button>
              }
            />
          ) : (
            <div className="space-y-2.5">
              {entries.map((entry, index) => (
                <McpServerCard
                  key={`${entry.name}-${index}`}
                  entry={entry}
                  expanded={expanded.has(index)}
                  duplicateName={
                    entries.filter((other) => other.name.trim() === entry.name.trim()).length > 1
                  }
                  onToggleExpand={() => toggleExpand(index)}
                  onUpdate={(updater) => updateEntry(index, updater)}
                  onRemove={() => setPendingDeleteIndex(index)}
                />
              ))}
            </div>
          )}
        </div>
      </Section>

      <ConfirmDialog
        open={pendingDeleteIndex !== null}
        title="删除 MCP 服务器"
        description={
          pendingDelete
            ? `删除后所有项目与聊天将不再加载全局服务器「${pendingDelete.name}」。项目内同名覆盖不受影响。`
            : ""
        }
        confirmLabel="删除"
        onConfirm={() => {
          if (pendingDeleteIndex !== null) removeServer(pendingDeleteIndex);
          setPendingDeleteIndex(null);
        }}
        onCancel={() => setPendingDeleteIndex(null)}
      />
    </div>
  );
}
