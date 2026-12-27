import { useState } from "react";
import { Field } from "./FieldLabel";
import { Input } from "../ui/input";
import { toast } from "../Toast";
import { parseBoundedNumberInput } from "../../lib/bounded-number-input";

interface NumberFieldProps {
  label: string;
  tip?: string;
  range: { min: number; max: number };
  placeholder: string;
  value?: number;
  error?: string;
  onCommit: (value: number | undefined) => void;
}

/** 仅编辑时保留字符串草稿。浏览器把非法数字显示为空时不能误删原配置。 */
export function NumberField({
  label,
  tip,
  range: { min, max },
  placeholder,
  value,
  error,
  onCommit,
}: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  function commit(input: HTMLInputElement) {
    setDraft(null);
    const text = input.value.trim();
    const next = text ? parseBoundedNumberInput(text, min, max) : undefined;
    if (
      input.validity.badInput ||
      next === null ||
      (next !== undefined && !Number.isInteger(next))
    ) {
      toast.error(`${label}需为 ${min}–${max} 之间的整数`);
      return;
    }
    if (next !== value) onCommit(next);
  }
  return (
    <Field label={label} tip={tip} error={error}>
      <Input
        aria-label={label}
        aria-invalid={Boolean(error)}
        type="number"
        min={min}
        max={max}
        step={1}
        value={draft ?? value ?? ""}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={(event) => commit(event.currentTarget)}
      />
    </Field>
  );
}
