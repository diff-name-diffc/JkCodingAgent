import { Trash2 } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import type { ModelLibraryEntry, ModelProvider } from "../../../types";
import { Input } from "../../ui/input";
import { Button } from "../../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";
import { useAhaSettings } from "../use-aha-settings";
import { FieldLabel } from "../FieldLabel";
import { NumberField } from "../NumberField";
import { TestButton } from "../TestButton";
import {
  CATEGORY_DEFS,
  categoryDef,
  ENTRY_CONTEXT_WINDOW_RANGE,
  ENTRY_MAX_TOKENS_RANGE,
  entryUsageTitles,
  patchLibraryEntry,
  removeLibraryEntry,
} from "./model-library";

export function ModelEntryRow({
  provider,
  entry,
  autoFocus = false,
}: {
  provider: ModelProvider;
  entry: ModelLibraryEntry;
  autoFocus?: boolean;
}) {
  const { settings, updateSettings, saveError } = useAhaSettings();
  if (!settings) return null;
  const def = categoryDef(entry.category);
  const usage = entryUsageTitles(settings, entry);
  const error = saveError?.fieldId === "model:" + entry.id ? saveError.message : null;

  function onPatch(patch: Partial<Omit<ModelLibraryEntry, "id" | "providerId">>) {
    updateSettings((prev) => patchLibraryEntry(prev, entry.id, patch), "model:" + entry.id);
  }

  return (
    <div className="min-w-0 space-y-3 rounded-lg border border-border-subtle bg-background p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 grow basis-48 space-y-1.5">
          <FieldLabel label="模型名称" tip="服务商接口中的模型标识，如 gpt-4o、deepseek-chat。" />
          <Input
            autoFocus={autoFocus}
            aria-label="模型名称"
            className="font-mono text-xs"
            value={entry.model}
            onChange={(event) => onPatch({ model: event.target.value })}
            onBlur={() => {
              if (entry.model.trim() !== entry.model) onPatch({ model: entry.model.trim() });
            }}
            placeholder="模型名称，如 gpt-4o"
            spellCheck={false}
          />
        </div>
        <div className="w-full shrink-0 space-y-1.5 @sm:w-36">
          <FieldLabel label="分类" />
          <Select
            value={entry.category}
            onValueChange={(value) => {
              const found = CATEGORY_DEFS.find((item) => item.category === value);
              if (found) onPatch({ category: found.category });
            }}
          >
            <SelectTrigger aria-label="模型分类" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CATEGORY_DEFS.map((item) => (
                <SelectItem key={item.category} value={item.category}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`移除模型 ${entry.model.trim() || "未命名模型"}`}
          title="移除模型"
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          onClick={() => updateSettings((prev) => removeLibraryEntry(prev, entry.id))}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>

      {def.hasCapacityFields ? (
        <div className="grid gap-3 @md:grid-cols-3">
          <div className="min-w-0 space-y-1.5">
            <FieldLabel label="显示名称" />
            <Input
              aria-label="显示名称"
              placeholder="留空用模型名"
              value={entry.alias ?? ""}
              onChange={(event) => onPatch({ alias: event.target.value })}
            />
          </div>
          <NumberField
            label="最大输出 tokens"
            range={ENTRY_MAX_TOKENS_RANGE}
            placeholder="服务端默认"
            value={entry.maxTokens}
            onCommit={(maxTokens) => onPatch({ maxTokens })}
          />
          <NumberField
            label="上下文窗口 tokens"
            range={ENTRY_CONTEXT_WINDOW_RANGE}
            placeholder="内核默认"
            value={entry.contextWindow}
            onCommit={(contextWindow) => onPatch({ contextWindow })}
          />
        </div>
      ) : (
        <div className="min-w-0 space-y-1.5">
          <FieldLabel label="显示名称" />
          <Input
            aria-label="显示名称"
            placeholder="留空用模型名"
            value={entry.alias ?? ""}
            onChange={(event) => onPatch({ alias: event.target.value })}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <TestButton
          key={`${provider.url}\u0000${provider.apiKey}\u0000${entry.model}`}
          disabled={!provider.url.trim() || !entry.model.trim()}
          onTest={() =>
            invoke<string>("dispatcher_test_model", {
              kind: def.testKind,
              config: {
                url: provider.url,
                apiKey: provider.apiKey,
                model: entry.model,
                active: true,
              },
            })
          }
        />
        {usage.length > 0 && (
          <span className="text-2xs text-muted-foreground">用于：{usage.join("、")}</span>
        )}
      </div>
      {!def.hasCapacityFields && (
        <p className="text-2xs leading-4 text-muted-foreground">
          测试会实际请求图片服务，可能产生费用。
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs leading-4 text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
