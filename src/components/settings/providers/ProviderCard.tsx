import { useState } from "react";
import { Check, Copy, Plus } from "lucide-react";
import type { ModelCategory, ModelProvider } from "../../../types";
import { ConnectionCard } from "../ConnectionCard";
import { useAhaSettings } from "../use-aha-settings";
import { useCopy } from "../../../hooks/use-copy";
import { ApiKeyInput } from "../ApiKeyInput";
import { ConfirmDialog } from "../ConfirmDialog";
import { FieldLabel } from "../FieldLabel";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import {
  addModelsToProvider,
  categoryDef,
  createEntry,
  modelsForProvider,
  patchProvider,
  providerLabel,
  providerCopyText,
  providerUsageTitles,
  removeProvider,
} from "./model-library";
import { FetchModelsButton } from "./FetchModelsButton";
import { ModelEntryRow } from "./ModelEntryRow";

export function ProviderCard({
  provider,
  expanded,
  defaultCategory,
  onToggleExpand,
}: {
  provider: ModelProvider;
  expanded: boolean;
  defaultCategory: ModelCategory;
  onToggleExpand: () => void;
}) {
  const { settings, updateSettings, saveError } = useAhaSettings();
  const [confirming, setConfirming] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const entries = modelsForProvider(settings?.modelLibrary ?? [], provider.id);
  const names = entries.map((entry) => entry.model.trim()).filter(Boolean);
  const name = providerLabel(provider);
  const { copied, copy } = useCopy(providerCopyText(provider.url, provider.apiKey, names));
  if (!settings) return null;

  const summary = names.length
    ? `${names.slice(0, 3).join("、")}${names.length > 3 ? ` 等 ${names.length} 个模型` : ""}`
    : `${provider.url.trim() || "待配置 API 地址"} · 0 个模型`;
  const usage = providerUsageTitles(settings, provider.id);
  const fieldId = "provider:" + provider.id;
  const error = saveError?.fieldId === fieldId ? saveError.message : null;

  function onPatch(patch: Partial<Omit<ModelProvider, "id">>) {
    updateSettings((prev) => patchProvider(prev, provider.id, patch), fieldId);
  }

  function addModel(category: ModelCategory) {
    const entry = { ...createEntry(category, provider.id) };
    updateSettings(
      (prev) => ({ ...prev, modelLibrary: [...prev.modelLibrary, entry] }),
      "model:" + entry.id,
    );
    setFocusId(entry.id);
  }

  return (
    <ConnectionCard
      name={name}
      label={"服务商 " + name}
      summary={summary}
      enabled={provider.enabled}
      expanded={expanded}
      onToggleExpand={onToggleExpand}
      onEnable={(enabled) => onPatch({ enabled })}
      extraActions={
        <Button
          variant="ghost"
          size="icon"
          aria-label={copied ? `已复制服务商 ${name} 配置` : `复制服务商 ${name} 配置`}
          title="复制三要素：API 地址、API Key、模型列表（换行分隔）"
          onClick={() => void copy()}
        >
          {copied ? <Check className="text-success" aria-hidden /> : <Copy aria-hidden />}
        </Button>
      }
      onRemove={() => setConfirming(true)}
    >
      {expanded && (
        <div className="space-y-4 border-t border-border-subtle p-4">
          <div className="grid gap-4 @md:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <FieldLabel label="服务商名称" tip="仅用于界面分组显示，例如 OpenAI、DeepSeek。" />
              <Input
                aria-label="服务商名称"
                value={provider.name}
                onChange={(event) => onPatch({ name: event.target.value })}
                placeholder="例如 OpenAI、DeepSeek、本地服务"
                spellCheck={false}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <FieldLabel
                label="API 地址"
                tip="服务商共享的 OpenAI 兼容接口地址，通常以 /v1 结尾；其下模型共用该地址。"
              />
              <Input
                aria-label="API 地址"
                value={provider.url}
                onChange={(event) => onPatch({ url: event.target.value })}
                onBlur={() => {
                  if (provider.url.trim() !== provider.url) onPatch({ url: provider.url.trim() });
                }}
                placeholder="https://api.example.com/v1"
                spellCheck={false}
              />
            </div>
            <div className="min-w-0 space-y-1.5 @md:col-span-2">
              <FieldLabel label="API Key" tip="凭据仅保存在当前服务商配置中，其下所有模型共用。" />
              <ApiKeyInput
                value={provider.apiKey}
                onChange={(apiKey) => onPatch({ apiKey })}
                onBlur={() => {
                  if (provider.apiKey.trim() !== provider.apiKey)
                    onPatch({ apiKey: provider.apiKey.trim() });
                }}
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FieldLabel
                  label="模型列表"
                  tip="同一服务商下可配置多个模型名称，每个模型可独立设置分类、容量和用途。"
                />
                <span className="text-2xs text-muted-foreground tabular-nums">
                  {entries.length} 个
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <FetchModelsButton
                  url={provider.url}
                  apiKey={provider.apiKey}
                  existing={entries}
                  category={defaultCategory}
                  onAdd={(names, category) =>
                    updateSettings(
                      (prev) => addModelsToProvider(prev, provider.id, names, category),
                      fieldId,
                    )
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => addModel(defaultCategory)}
                >
                  <Plus aria-hidden />
                  添加模型
                </Button>
              </div>
            </div>

            {!entries.length ? (
              <div className="rounded-lg border border-dashed border-border bg-background px-4 py-6 text-center text-xs leading-5 text-muted-foreground">
                该服务商下还没有模型。点击「添加模型」手动输入，或点击「获取模型」批量选择。
              </div>
            ) : (
              <div className="space-y-2">
                {entries.map((entry) => (
                  <ModelEntryRow
                    key={entry.id}
                    provider={provider}
                    entry={entry}
                    autoFocus={entry.id === focusId}
                  />
                ))}
              </div>
            )}
            <p className="text-2xs leading-4 text-muted-foreground">
              新添加模型默认使用「{categoryDef(defaultCategory).label}」分类；可在模型行内单独修改。
            </p>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        title={`删除服务商「${name}」？`}
        description={
          usage.length
            ? `将同时移除其下 ${entries.length} 个模型与凭据，${usage.join("、")} 的绑定将失效，需要重新选择。`
            : `将同时移除其下 ${entries.length} 个模型及保存的凭据。`
        }
        onConfirm={() => updateSettings((prev) => removeProvider(prev, provider.id))}
        onCancel={() => setConfirming(false)}
      />
    </ConnectionCard>
  );
}
