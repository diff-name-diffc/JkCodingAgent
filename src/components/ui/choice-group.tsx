import { Button } from "./button";

export function ChoiceGroup<T extends string>({
  label,
  choices,
  value,
  onChange,
  disabled,
}: {
  label: string;
  choices: readonly (readonly [T, string])[];
  value: T;
  onChange: (next: T) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex items-center gap-0.5 rounded-lg border border-border-subtle bg-muted p-1"
    >
      {choices.map(([key, text]) => (
        <Button
          key={key}
          variant="ghost"
          size="sm"
          disabled={disabled}
          aria-pressed={value === key}
          className="aria-pressed:bg-surface-elevated aria-pressed:text-foreground aria-pressed:shadow-xs"
          onClick={() => onChange(key)}
        >
          {text}
        </Button>
      ))}
    </div>
  );
}
