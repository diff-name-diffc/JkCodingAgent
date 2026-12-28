import * as React from "react";
import { cn } from "../../lib/cn";

interface SwitchProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

export const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
  ({ checked, onCheckedChange, disabled = false, className, onClick, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) onCheckedChange(!checked);
      }}
      className={cn(
        "relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full pointer-coarse:size-control-touch focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex h-control-xs w-control-xl items-center rounded-full border p-0.5 motion-safe:transition-colors",
          checked ? "border-primary bg-primary" : "border-control-border bg-muted",
        )}
      >
        <span
          className={cn(
            "block size-icon-md rounded-full shadow-xs motion-safe:transition-transform motion-reduce:transition-none",
            checked ? "translate-x-switch-thumb bg-primary-foreground" : "bg-foreground-secondary",
          )}
        />
      </span>
    </button>
  ),
);
Switch.displayName = "Switch";
