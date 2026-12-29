import { useId } from "react";
import { useAhaSettings } from "../use-aha-settings";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "../../ui/select";
import { FieldLabel } from "../FieldLabel";
import type { ModelProvider } from "../../../types";
import {
  bindPurpose,
  enabledModelsForCategory,
  entryLabel,
  getPurposeBinding,
  providerLabel,
  type PurposeDef,
} from "./model-library";

const UNBOUND = "__unbound__";
const PREVIOUS = "__previous__";

export function PurposeSelect({ def }: { def: PurposeDef }) {
  const { settings, updateSettings, saveError } = useAhaSettings();
  const id = useId();
  if (!settings) return null;
  const binding = getPurposeBinding(settings, def.kind);
  const options = enabledModelsForCategory(settings, def.category);
  const providers = (settings.modelProviders ?? []).filter((provider) => provider.enabled);
  const groups = providers
    .map((provider) => ({
      provider,
      items: options.filter((entry) => entry.providerId === provider.id),
    }))
    .filter((group) => group.items.length > 0);
  const groupedIds = new Set(groups.flatMap((group) => group.items.map((entry) => entry.id)));
  const ungrouped = options.filter((entry) => !groupedIds.has(entry.id));
  const current = options.find((entry) => entry.id === binding?.libraryId);
  const previous =
    binding && !current
      ? binding.libraryId
        ? "原模型已停用或删除"
        : (binding.model || binding.url) + "（手动配置）"
      : null;
  const fieldId = "purpose:" + def.kind;
  const error = saveError?.fieldId === fieldId ? saveError.message : null;

  return (
    <div className="grid min-w-0 items-center gap-2 py-3 @lg:grid-cols-2 @lg:gap-4">
      <div className="min-w-0">
        <FieldLabel label={def.title} />
        <p id={id} className="mt-1 text-xs leading-5 text-muted-foreground">
          {def.description}
        </p>
      </div>
      <div className="min-w-0">
        <Select
          value={current?.id ?? (previous ? PREVIOUS : UNBOUND)}
          onValueChange={(value) => {
            const target = value === UNBOUND ? null : options.find((entry) => entry.id === value);
            if (value === UNBOUND || target) {
              updateSettings((prev) => bindPurpose(prev, def.kind, target ?? null), fieldId);
            }
          }}
        >
          <SelectTrigger
            aria-label={def.title}
            aria-describedby={id}
            aria-invalid={Boolean(error)}
            className="w-full min-w-0 [&>span]:min-w-0 [&>span]:truncate"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={UNBOUND}>未绑定</SelectItem>
            {previous && (
              <SelectItem disabled value={PREVIOUS}>
                {previous}
              </SelectItem>
            )}
            {groups.map((group) => (
              <PurposeGroup key={group.provider.id} provider={group.provider} items={group.items} />
            ))}
            {ungrouped.length > 0 && <PurposeGroup label="其他模型" items={ungrouped} />}
          </SelectContent>
        </Select>
        {error && (
          <p role="alert" className="mt-1 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

function PurposeGroup({
  provider,
  label,
  items,
}: {
  provider?: ModelProvider;
  label?: string;
  items: ReturnType<typeof enabledModelsForCategory>;
}) {
  return (
    <SelectGroup>
      <SelectLabel>{provider ? providerLabel(provider) : label}</SelectLabel>
      {items.map((entry) => (
        <SelectItem key={entry.id} value={entry.id}>
          {entryLabel(entry)}
          {entry.contextWindow ? (
            <span className="ms-2 text-2xs text-muted-foreground tabular-nums">
              {entry.contextWindow.toLocaleString()} tokens
            </span>
          ) : null}
        </SelectItem>
      ))}
    </SelectGroup>
  );
}
