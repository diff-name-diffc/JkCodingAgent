import type { ReactNode } from "react";
import { CircleHelp } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

export function FieldLabel({ label, tip }: { label: string; tip?: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground pointer-coarse:gap-0">
      <span>{label}</span>
      {tip && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="inline-flex size-control-xs shrink-0 items-center justify-center rounded-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring pointer-coarse:size-control-touch"
              aria-label={`${label}说明`}
            >
              <CircleHelp className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-64">
            {tip}
          </TooltipContent>
        </Tooltip>
      )}
    </span>
  );
}

export function Field({
  label,
  tip,
  error,
  children,
}: {
  label: string;
  tip?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <FieldLabel label={label} tip={tip} />
      {children}
      {error && (
        <p role="alert" className="text-xs leading-4 text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
