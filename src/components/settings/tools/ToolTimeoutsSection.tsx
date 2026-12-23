import { useId, useState } from "react";
import { useAhaSettings } from "../use-aha-settings";
import { Section } from "../Section";
import { FieldLabel } from "../FieldLabel";
import { parseBoundedNumberInput } from "../../../lib/bounded-number-input";
import { toast } from "../../Toast";
import {
  patchToolTimeouts,
  timeoutFieldValue,
  TOOL_TIMEOUT_FIELD_DEFS,
  type ToolTimeoutFieldDef,
} from "./tool-timeouts";
import { Input } from "../../ui/input";

export function ToolTimeoutsSection() {
  const store = useAhaSettings();
  if (store.loading || !store.settings) return null;

  return (
    <Section
      title="图片工具超时"
      description="长耗时图片工具的默认超时预算（秒）；Agent 也可在调用参数中声明更长预算，上限一致。留空使用内置默认值。"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {TOOL_TIMEOUT_FIELD_DEFS.map((def) => (
          <ToolTimeoutField key={def.key} def={def} />
        ))}
      </div>
    </Section>
  );
}

function ToolTimeoutField({ def }: { def: ToolTimeoutFieldDef }) {
  const store = useAhaSettings();
  const settings = store.settings;
  const current = settings ? timeoutFieldValue(settings, def.key) : undefined;
  const [draft, setDraft] = useState(current != null ? String(current) : "");
  const fieldId = `tool-timeout:${def.key}`;
  const errorId = useId();
  const fieldError = store.saveError?.fieldId === fieldId ? store.saveError.message : null;

  function commit(badInput: boolean) {
    if (!settings) return;
    const trimmed = draft.trim();
    if (trimmed === "" && badInput) {
      toast.error(`${def.label}超时需为 ${def.min}–${def.max} 之间的数值`);
      setDraft(current != null ? String(current) : "");
      return;
    }
    if (trimmed === "") {
      setDraft("");
      if (current !== undefined) {
        store.updateSettings((prev) => patchToolTimeouts(prev, def.key, undefined), fieldId);
      }
      return;
    }
    const parsed = parseBoundedNumberInput(trimmed, def.min, def.max);
    if (parsed === null) {
      toast.error(`${def.label}超时需为 ${def.min}–${def.max} 之间的数值`);
      setDraft(current != null ? String(current) : "");
      return;
    }
    const next = Math.floor(parsed);
    setDraft(String(next));
    if (next !== current) {
      store.updateSettings((prev) => patchToolTimeouts(prev, def.key, next), fieldId);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-border-subtle bg-card p-3">
      <FieldLabel label={`${def.label}超时`} tip={def.tip} />
      <Input
        aria-label={`${def.label}超时（秒）`}
        aria-invalid={Boolean(fieldError)}
        aria-describedby={fieldError ? errorId : undefined}
        type="number"
        min={def.min}
        max={def.max}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => commit(e.currentTarget.validity.badInput)}
        placeholder={`默认 ${def.defaultSecs} 秒`}
        spellCheck={false}
      />
      <p className="text-[10px] text-muted-foreground">
        单位：秒 · 范围 {def.min}–{def.max}
      </p>
      {fieldError && (
        <p id={errorId} className="text-[11px] leading-4 text-destructive" role="alert">
          {fieldError}
        </p>
      )}
    </div>
  );
}
