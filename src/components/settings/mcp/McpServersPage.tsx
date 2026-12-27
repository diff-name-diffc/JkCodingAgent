import { useCallback, useEffect, useState, useRef } from "react";
import type { KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Plug, Plus, RefreshCw } from "lucide-react";
import type { McpConfig } from "../../../types";
import { toast } from "../../Toast";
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
  const [entries, setSnapshot] = useState<McpEntry[]>([]);
  const latest = useRef(entries);
  const setEntries = useCallback((next: McpEntry[]) => {
    latest.current = next;
    setSnapshot(next);
  }, []);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | null>(null);
  const [mode, setMode] = useState<EditorMode>("form");
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);

  const requestId = useRef(0);
  const {
    scheduleSave,
    flush,
    cancelPending,
    discardPending,
    getRevision,
    getStatus,
    error: saveError,
  } = useAutoSaveSource({
    id: "mcp-servers",
    read: () => latest.current,
    save: async (next) => {
      await invoke<McpConfig>("mcp_global_config_save", { config: toConfig(next) });
      // 表单顺序和未提交的行尾输入属于编辑器，不能用后端字典排序重置焦点。
      return next;
    },
    onSaved: setEntries,
  });

  const loadConfig = useCallback(async (): Promise<McpConfig | null> => {
    const id = ++requestId.current;
    if (!(await flush()) || getStatus().dirty || id !== requestId.current) return null;
    const revision = getRevision();
    setLoading(true);
    setLoadError(null);
    try {
      const config = await invoke<McpConfig>("mcp_global_config_get");
      if (id !== requestId.current || revision !== getRevision()) return null;
      setEntries(toEntries(config));
      setExpanded(new Set());
      return config;
    } catch (err) {
      if (id === requestId.current) setLoadError(String(err));
      return null;
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [flush, getRevision, getStatus, setEntries]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  function updateEntry(index: number, updater: (entry: McpEntry) => McpEntry) {
    setEntries(latest.current.map((entry, i) => (i === index ? updater(entry) : entry)));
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
    const prev = latest.current;
    const newIndex = prev.length;
    setEntries([
      ...prev,
      { name: nextServerName(prev), server: { ...EMPTY_SERVER, args: [], env: {} } },
    ]);
    setExpanded((prev) => new Set(prev).add(newIndex));
    scheduleSave();
  }

  function removeServer(index: number) {
    setEntries(latest.current.filter((_, i) => i !== index));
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

  /** 表单 → JSON：序列化最新草稿，格式错误时留在表单。 */
  function switchToJson() {
    if (mode === "json") return;
    try {
      setJsonText(serializeConfig(toConfig(latest.current)));
    } catch (error) {
      toast.error(String(error));
      return;
    }
    void flush();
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
    if (jsonError || saveError) discardPending();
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
        description="聊天按分类勾选工具，项目可用 .jkcodingagent/mcp.json 覆盖同名服务器。内核支持 HTTP 和 stdio，后者使用会话工作目录。"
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
                  disabled={loading || !!loadError}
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
                {jsonError || saveError ? "放弃草稿并刷新" : "刷新"}
              </Button>
              {mode === "form" && (
                <Button
                  type="button"
                  size="sm"
                  disabled={loading || !!loadError}
                  onClick={addServer}
                >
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
                className="min-h-80 resize-y font-mono text-xs"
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
                <Button
                  type="button"
                  size="sm"
                  disabled={loading || !!loadError}
                  onClick={addServer}
                >
                  添加服务器
                </Button>
              }
            />
          ) : (
            <div className="space-y-2.5">
              {entries.map((entry, index) => (
                <McpServerCard
                  key={index}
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
