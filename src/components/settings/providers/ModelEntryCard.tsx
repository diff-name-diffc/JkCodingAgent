import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, Pencil, Trash2 } from "lucide-react";
import { useAhaSettings } from "../use-aha-settings";
import { ApiKeyInput } from "../ApiKeyInput";
import { ConfirmDialog } from "../ConfirmDialog";
import { FieldLabel } from "../FieldLabel";
import { StatusBadge } from "../StatusBadge";
import { TestButton } from "../TestButton";
import { toast } from "../../Toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip";
import { Switch } from "../../ui/switch";
import { isImeComposing } from "../../../lib/keyboard-bindings";
import { parseBoundedNumberInput } from "../../../lib/bounded-number-input";
import type { ModelLibraryEntry } from "../../../types";
import {
  entryLabel,
  ENTRY_CONTEXT_WINDOW_RANGE,
  ENTRY_MAX_TOKENS_RANGE,
  type ModelCategoryDef,
} from "./model-library";
import { ProviderIcon } from "./ProviderIcon";
import { ModelNameField } from "./ModelNameField";
import { Input } from "../../ui/input";
import { cn } from "../../../lib/cn";
import { Button } from "../../ui/button";

/**
 * 模型库条目卡片：品牌图标 + 别名 + 状态徽标 + 启用开关 + 删除，
 * 展开后编辑 model / URL / API Key，并可「获取模型」「测试连接」。
 * 「获取模型」的结果以可搜索下拉形式展示在模型名称输入框下方。
 * 父组件必须以 key={entry.id} 渲染。
 */
export function ModelEntryCard({
  entry,
  def,
  expanded,
  usageTitles,
  testStatus,
  onToggleExpand,
  onPatch,
  onRemove,
  onTestResult,
}: {
  entry: ModelLibraryEntry;
  def: ModelCategoryDef;
  expanded: boolean;
  /** 引用该条目的用途标题（删除确认时展示）。 */
  usageTitles: string[];
  testStatus: "ok" | "failed" | "untested";
  onToggleExpand: () => void;
  onPatch: (patch: Partial<Omit<ModelLibraryEntry, "id" | "category">>) => void;
  onRemove: () => void;
  onTestResult: (status: "ok" | "failed") => void;
}) {
  const store = useAhaSettings();
  const [url, setUrl] = useState(entry.url);
  const [apiKey, setApiKey] = useState(entry.apiKey);
  // 容量草稿用字符串承载（允许中间态为空/非法），失焦时解析提交。
  const [maxTokensDraft, setMaxTokensDraft] = useState(
    entry.maxTokens != null ? String(entry.maxTokens) : "",
  );
  const [contextWindowDraft, setContextWindowDraft] = useState(
    entry.contextWindow != null ? String(entry.contextWindow) : "",
  );
  const [editingAlias, setEditingAlias] = useState(false);
  const [aliasDraft, setAliasDraft] = useState("");
  const aliasInputRef = useRef<HTMLInputElement>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const alias = entryLabel(entry);
  const enabled = entry.enabled !== false;
  const fieldId = `model:${entry.id}`;
  const fieldError = store.saveError?.fieldId === fieldId ? store.saveError.message : null;

  function commitField(field: "model" | "url" | "apiKey", value: string) {
    const next = value.trim();
    if (next === entry[field]) return;
    onPatch({ [field]: next });
  }

  /** 容量字段失焦提交：空 → 清除（undefined，后端序列化时整个键被丢弃）；
   * 越界/非法 → 还原草稿为已存值并提示，不提交。badInput=true 表示浏览器把
   * 非法键入（如 "abc"）规整成了空值——那是非法输入而非用户清空，同样还原，
   * 避免静默清掉已配置值。 */
  function commitCapacityField(
    field: "maxTokens" | "contextWindow",
    draft: string,
    range: { min: number; max: number },
    label: string,
    resetDraft: (value: string) => void,
    badInput: boolean,
  ) {
    const current = entry[field];
    const trimmed = draft.trim();
    if (trimmed === "" && badInput) {
      toast.error(`${label}需为 ${range.min}–${range.max} 之间的数值`);
      resetDraft(current != null ? String(current) : "");
      return;
    }
    if (trimmed === "") {
      resetDraft("");
      if (current !== undefined) {
        onPatch(field === "maxTokens" ? { maxTokens: undefined } : { contextWindow: undefined });
      }
      return;
    }
    const parsed = parseBoundedNumberInput(trimmed, range.min, range.max);
    if (parsed === null) {
      toast.error(`${label}需为 ${range.min}–${range.max} 之间的数值`);
      resetDraft(current != null ? String(current) : "");
      return;
    }
    const next = Math.floor(parsed);
    resetDraft(String(next));
    if (next !== current) {
      onPatch(field === "maxTokens" ? { maxTokens: next } : { contextWindow: next });
    }
  }

  function commitAlias() {
    setEditingAlias(false);
    const next = aliasDraft.trim();
    if (next !== (entry.alias ?? "")) onPatch({ alias: next });
  }

  useEffect(() => {
    if (editingAlias) {
      aliasInputRef.current?.focus();
      aliasInputRef.current?.select();
    }
  }, [editingAlias]);

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-border-subtle bg-card transition-colors",
        !enabled && "bg-muted/25",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 @max-3xs:px-2">
        <div className="flex min-w-32 grow basis-48 items-center gap-2">
          {editingAlias ? (
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <ProviderIcon url={entry.url} name={alias} />
              <Input
                ref={aliasInputRef}
                aria-label="模型显示名称"
                className="h-8 min-w-32 max-w-60 flex-1 text-xs"
                value={aliasDraft}
                onChange={(e) => setAliasDraft(e.target.value)}
                onBlur={commitAlias}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (isImeComposing(e)) return;
                    commitAlias();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setEditingAlias(false);
                  }
                }}
                spellCheck={false}
              />
            </div>
          ) : (
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-2.5 pointer-coarse:min-h-control-touch rounded-md py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
              <ProviderIcon url={entry.url} name={alias} />
              <span
                className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground"
                title={alias}
              >
                {alias}
              </span>
            </button>
          )}
        </div>

        <div className="ms-auto flex flex-wrap items-center justify-end gap-2 @max-3xs:gap-1">
          {!editingAlias && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label={`重命名模型 ${alias}`}
              title="重命名"
              onClick={() => {
                setAliasDraft(entry.alias ?? "");
                setEditingAlias(true);
              }}
            >
              <Pencil aria-hidden="true" />
            </Button>
          )}
          <StatusBadge status={testStatus} />
          {!enabled && <span className="text-2xs text-muted-foreground">已停用</span>}
          <Tooltip>
            <TooltipTrigger asChild>
              <Switch
                checked={enabled}
                aria-label={enabled ? "停用模型" : "启用模型"}
                onCheckedChange={(next) => onPatch({ enabled: next })}
              />
            </TooltipTrigger>
            <TooltipContent side="top">
              {enabled ? "停用后不再出现在模型用途的选项中" : "启用后可绑定到模型用途"}
            </TooltipContent>
          </Tooltip>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={() => setConfirmingDelete(true)}
            aria-label={`删除模型 ${alias}`}
            title="删除模型"
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </div>

      {usageTitles.length > 0 && (
        <div className="border-t border-border-subtle bg-muted/25 px-3.5 py-1.5 text-2xs text-foreground-secondary">
          已用于：{usageTitles.join("、")}
        </div>
      )}

      {expanded && (
        <div className="space-y-4 border-t border-border-subtle p-4">
          <ModelNameField
            committedValue={entry.model}
            fetchable={def.isModelListFetchable}
            apiBase={entry.url}
            apiKey={entry.apiKey}
            onCommit={(value) => onPatch({ model: value })}
          />

          <div className="space-y-2">
            <FieldLabel
              label="API 地址（URL）"
              tip="服务商的 OpenAI 兼容接口地址，通常以 /v1 结尾。"
            />
            <Input
              aria-label="API 地址（URL）"
              className="font-mono text-xs"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onBlur={() => commitField("url", url)}
              placeholder="https://api.example.com/v1"
              spellCheck={false}
            />
          </div>

          <div className="space-y-2">
            <FieldLabel label="API Key" tip="在服务商控制台创建的密钥，仅保存在本机。" />
            <ApiKeyInput
              value={apiKey}
              onChange={setApiKey}
              onBlur={() => commitField("apiKey", apiKey)}
            />
          </div>

          {def.hasCapacityFields && (
            <div className="grid grid-cols-1 gap-4 @md:grid-cols-2">
              <div className="space-y-2">
                <FieldLabel
                  label="输出预算（maxTokens）"
                  tip="单次请求输出与思考链共享的 token 上限。留空由服务端默认预算接管；思考模型预算过小可能导致空响应。"
                />
                <Input
                  aria-label="输出预算（maxTokens）"
                  type="number"
                  min={ENTRY_MAX_TOKENS_RANGE.min}
                  max={ENTRY_MAX_TOKENS_RANGE.max}
                  value={maxTokensDraft}
                  onChange={(e) => setMaxTokensDraft(e.target.value)}
                  onBlur={(e) =>
                    commitCapacityField(
                      "maxTokens",
                      maxTokensDraft,
                      ENTRY_MAX_TOKENS_RANGE,
                      "输出预算",
                      setMaxTokensDraft,
                      e.currentTarget.validity.badInput,
                    )
                  }
                  placeholder="留空 = 服务端默认"
                  spellCheck={false}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel
                  label="上下文窗口"
                  tip="模型上下文窗口的 token 总容量，驱动上下文裁剪与容量展示；留空使用模型默认窗口。"
                />
                <Input
                  aria-label="上下文窗口（contextWindow）"
                  type="number"
                  min={ENTRY_CONTEXT_WINDOW_RANGE.min}
                  max={ENTRY_CONTEXT_WINDOW_RANGE.max}
                  value={contextWindowDraft}
                  onChange={(e) => setContextWindowDraft(e.target.value)}
                  onBlur={(e) =>
                    commitCapacityField(
                      "contextWindow",
                      contextWindowDraft,
                      ENTRY_CONTEXT_WINDOW_RANGE,
                      "上下文窗口",
                      setContextWindowDraft,
                      e.currentTarget.validity.badInput,
                    )
                  }
                  placeholder="留空 = 模型默认"
                  spellCheck={false}
                />
              </div>
            </div>
          )}

          {fieldError && (
            <p
              className="rounded-md bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive"
              role="alert"
            >
              {fieldError}
            </p>
          )}

          <TestButton
            label="测试连接"
            disabled={!entry.url.trim() || !entry.model.trim()}
            onResult={(result) => {
              if (result) onTestResult(result.status === "success" ? "ok" : "failed");
            }}
            onTest={() =>
              invoke<string>("dispatcher_test_model", {
                kind: def.testKind,
                config: {
                  url: entry.url,
                  apiKey: entry.apiKey,
                  model: entry.model,
                  active: true,
                },
              })
            }
          />
        </div>
      )}

      <ConfirmDialog
        open={confirmingDelete}
        title={`删除「${alias}」？`}
        description={
          usageTitles.length > 0
            ? `删除后使用此模型的 ${usageTitles.length} 个用途（${usageTitles.join("、")}）将失效，需要重新绑定。`
            : "删除后该模型条目将被移除。"
        }
        onConfirm={() => {
          setConfirmingDelete(false);
          onRemove();
        }}
        onCancel={() => setConfirmingDelete(false)}
      />
    </div>
  );
}
