import { Search } from "lucide-react";
import type { ComponentPropsWithRef } from "react";
import { cn } from "../../lib/cn";
import { Input } from "./input";

type SearchFieldProps = Omit<ComponentPropsWithRef<"input">, "onChange" | "value" | "type"> & {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
};

export function SearchField({
  value,
  onChange,
  placeholder,
  className,
  ...props
}: SearchFieldProps) {
  return (
    <div className="relative min-w-0">
      <Search
        className="pointer-events-none absolute start-3 top-1/2 size-icon-md -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        type="search"
        value={value}
        aria-label={placeholder}
        placeholder={placeholder}
        className={cn("h-control-md ps-9", className)}
        spellCheck={false}
        onChange={(event) => onChange(event.currentTarget.value)}
        {...props}
      />
    </div>
  );
}
