import { ConnectionCard } from "../ConnectionCard";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ModelLibraryEntry } from "../../../types";
import { Input } from "../../ui/input";
import { useAhaSettings } from "../use-aha-settings";
import { ApiKeyInput } from "../ApiKeyInput";
import { ConfirmDialog } from "../ConfirmDialog";
import { FieldLabel } from "../FieldLabel";
import { NumberField } from "../NumberField";
import { TestButton } from "../TestButton";
import {
  entryLabel,
  ENTRY_CONTEXT_WINDOW_RANGE,
  ENTRY_MAX_TOKENS_RANGE,
  type ModelCategoryDef,
} from "./model-library";
import { ModelNameField } from "./ModelNameField";

interface ModelEntryProps {
  entry: ModelLibraryEntry;
  def: ModelCategoryDef;
  expanded: boolean;
  usageTitles: string[];
  onToggleExpand: () => void;
  onPatch: (patch: Partial<Omit<ModelLibraryEntry, "id" | "category">>) => void;
  onRemove: () => void;
}

export function ModelEntryCard({
  entry,
  def,
  expanded,
  usageTitles,
  onToggleExpand,
  onPatch,
  onRemove,
}: ModelEntryProps) {
  const { saveError } = useAhaSettings();
  const [confirming, setConfirming] = useState(false);
  const [revision, setRevision] = useState(0);
  const name = entryLabel(entry);
  const usage = usageTitles.join("、");
  const error = saveError?.fieldId === "model:" + entry.id ? saveError.message : null;
  const { url, apiKey, model } = entry;

  function updateEndpoint(field: "url" | "apiKey" | "model", value: string) {
    if (entry[field] === value) return;
    setRevision((v) => v + 1);
    onPatch({ [field]: value });
  }

  return (
    <ConnectionCard
      name={name}
      label={"模型 " + name}
      summary={usage || model || "待配置"}
      enabled={entry.enabled}
      expanded={expanded}
      onToggleExpand={onToggleExpand}
      onEnable={(enabled) => onPatch({ enabled })}
      onRemove={() => setConfirming(true)}
    >
      {expanded && (
        <div className="space-y-4 border-t border-border-subtle p-4">
          <div className="grid gap-4 @md:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <FieldLabel
                label="API 地址"
                tip={
                  def.hasCapacityFields
                    ? "填写 OpenAI 兼容接口地址，通常以 /v1 结尾。"
                    : "填写图片服务的接口地址。"
                }
              />
              <Input
                aria-label="API 地址"
                value={url}
                onChange={(e) => updateEndpoint("url", e.target.value)}
                onBlur={() => updateEndpoint("url", url.trim())}
                placeholder="https://api.example.com/v1"
                spellCheck={false}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <FieldLabel label="API Key" tip="凭据保存在当前设备。" />
              <ApiKeyInput
                value={apiKey}
                onChange={(v) => updateEndpoint("apiKey", v)}
                onBlur={() => updateEndpoint("apiKey", apiKey.trim())}
              />
            </div>
          </div>
          <ModelNameField
            committedValue={model}
            apiBase={url}
            apiKey={apiKey}
            onCommit={(v) => updateEndpoint("model", v)}
          />
          <div className="space-y-1.5">
            <FieldLabel label="显示名称" />
            <Input
              aria-label="显示名称"
              placeholder="留空时显示模型名称"
              value={entry.alias ?? ""}
              onChange={(e) => onPatch({ alias: e.target.value })}
            />
          </div>
          {def.hasCapacityFields && (
            <div className="grid gap-4 @md:grid-cols-2">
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
          )}
          {!def.hasCapacityFields && (
            <p className="text-xs leading-5 text-muted-foreground">
              测试会实际请求图片服务，可能产生费用。
            </p>
          )}
          <TestButton
            key={revision}
            disabled={!url.trim() || !model.trim()}
            onTest={() =>
              invoke<string>("dispatcher_test_model", {
                kind: def.testKind,
                config: { url, apiKey, model, active: true },
              })
            }
          />
        </div>
      )}
      {error && (
        <p role="alert" className="px-4 pb-3 text-xs text-destructive">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        title={`删除「${name}」？`}
        description={
          usage ? `${usage} 的模型绑定将失效，需要重新选择。` : "此操作会移除模型和对应的凭据。"
        }
        onConfirm={onRemove}
        onCancel={() => setConfirming(false)}
      />
    </ConnectionCard>
  );
}
