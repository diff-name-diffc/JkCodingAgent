import type * as React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "../../lib/cn";

export interface DetailSectionProps {
  title: React.ReactNode;
  hint?: React.ReactNode;
  actions?: React.ReactNode;
  onToggle?: () => void;
  open?: boolean;
  className?: string;
  children?: React.ReactNode;
}

export function DetailSection({
  title,
  hint,
  actions,
  onToggle,
  open,
  className,
  children,
}: DetailSectionProps) {
  return (
    <section className={cn("space-y-2", className)}>
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
        {onToggle ? (
          <h3 className="m-0 min-w-0 flex-1 text-xs font-semibold text-foreground">
            <button
              type="button"
              className="flex w-full items-center gap-1.5 rounded-md py-1 text-left hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
              onClick={onToggle}
              aria-expanded={open}
            >
              {open ? (
                <ChevronDown
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              ) : (
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              )}
              <span>{title}</span>
              {hint != null && <span className="font-normal text-muted-foreground">{hint}</span>}
            </button>
          </h3>
        ) : (
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-2">
            <h3 className="m-0 text-xs font-semibold text-foreground">{title}</h3>
            {hint != null && <span className="text-[11px] text-muted-foreground">{hint}</span>}
          </div>
        )}
        {actions != null && (
          <div className="ml-auto flex shrink-0 items-center gap-1.5">{actions}</div>
        )}
      </div>
      {children}
    </section>
  );
}
