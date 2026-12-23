import { useId } from "react";
import { useAhaSettings } from "../use-aha-settings";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import type { DispatcherModelConfig, ModelCategory } from "../../../types";
import {
  bindPurpose,
  getPurposeBinding,
  getPurposeConfigs,
  modelCapabilityTags,
  type PurposeDef,
} from "./provider-registry";
import {
  entriesForCategory,
  entryLabel,
  findEnabledEntryForConfig,
  purposeCategory,
} from "./model-library";

const UNBOUND = "__unbound__";
const STALE = "__stale__";
const MANUAL = "__manual__";

/**
 * 模型用途绑定下拉：选项来自「模型服务」页对应分类的模型库条目。
 * 选中后写入对库条目的 libraryId 引用（凭据与容量读取时由库回填）。
 */
export function PurposeSelect({
  def,
  onNavigateProviders,
}: {
  def: PurposeDef;
  onNavigateProviders: (category: ModelCategory) => void;
}) {
  const store = useAhaSettings();
  const settings = store.settings;
  const category = purposeCategory(def.kind);
  const errorId = useId();
  const entries = entriesForCategory(settings?.modelLibrary ?? [], category, {
    enabledOnly: true,
  });

  const binding = settings ? getPurposeBinding(settings, def.kind) : null;
  const boundEntry = settings
    ? findEnabledEntryForConfig(settings.modelLibrary ?? [], binding)
    : undefined;

  const rawConfig: DispatcherModelConfig | undefined = settings
    ? def.kind === "review"
      ? settings.review?.modelConfig
      : getPurposeConfigs(settings, def.kind).find((config) => config.active)
    : undefined;

  const staleConfig = !boundEntry && rawConfig?.libraryId ? rawConfig : undefined;
  const manualConfig =
    !boundEntry && !rawConfig?.libraryId && rawConfig?.url.trim() ? rawConfig : undefined;

  const bindingValue = boundEntry
    ? boundEntry.id
    : staleConfig
      ? STALE
      : manualConfig
        ? MANUAL
        : UNBOUND;

  const staleLabel = staleConfig
    ? staleConfig.model || staleConfig.url || staleConfig.libraryId || ""
    : "";
  const manualLabel = manualConfig ? manualConfig.model || manualConfig.url : "";
  const triggerLabel = boundEntry
    ? entryLabel(boundEntry)
    : staleConfig
      ? `${staleLabel}（已失效）`
      : manualConfig
        ? `${manualLabel}（手动配置）`
        : "未配置";

  const fieldId = `purpose:${def.kind}`;
  const fieldError = store.saveError?.fieldId === fieldId ? store.saveError.message : null;

  function handleChange(value: string) {
    if (value === UNBOUND || value === STALE) {
      store.updateSettings(
        (prev) => bindPurpose(prev, def.kind, { url: "", apiKey: "", model: "" }),
        fieldId,
      );
      return;
    }
    if (value === MANUAL) return;
    const entry = entries.find((item) => item.id === value);
    if (!entry) return;
    store.updateSettings((prev) => bindPurpose(prev, def.kind, entry), fieldId);
  }

  if (entries.length === 0 && !staleConfig && !manualConfig) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
        <span>该分类暂无可用模型</span>
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto px-0 text-xs"
          onClick={() => onNavigateProviders(category)}
        >
          前往「模型服务」添加
        </Button>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 space-y-1.5">
      <Select value={bindingValue} onValueChange={handleChange}>
        <SelectTrigger
          aria-label={def.title}
          aria-invalid={Boolean(fieldError)}
          aria-describedby={fieldError ? errorId : undefined}
          className="w-full min-w-0 text-xs [&>span]:min-w-0 [&>span]:truncate"
        >
          <SelectValue placeholder="未配置">{triggerLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={UNBOUND}>未配置</SelectItem>
          {staleConfig && (
            <SelectItem value={STALE}>
              <span className="flex min-w-0 flex-col gap-0.5 py-0.5">
                <span className="truncate font-medium">{staleLabel}</span>
                <span className="text-[11px] font-normal text-warning">
                  条目已停用或不在模型库中；改选「未配置」或其它模型可清除
                </span>
              </span>
            </SelectItem>
          )}
          {manualConfig && (
            <SelectItem value={MANUAL}>
              <span className="block truncate">{manualLabel}（手动配置）</span>
            </SelectItem>
          )}
          {entries.map((entry) => (
            <SelectItem key={entry.id} value={entry.id}>
              <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="truncate">{entryLabel(entry)}</span>
                {modelCapabilityTags(entry.model, entry.contextWindow).map((tag) => (
                  <Badge
                    key={tag}
                    variant="outline"
                    className="px-1.5 py-0 text-[10px] font-normal"
                  >
                    {tag}
                  </Badge>
                ))}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {fieldError && (
        <p id={errorId} className="text-xs leading-5 text-destructive" role="alert">
          {fieldError}
        </p>
      )}
    </div>
  );
}
