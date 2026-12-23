import type * as React from "react";
import { cn } from "../../lib/cn";

export type ActivityRowStatus = "running" | "success" | "error" | "neutral";

export interface ActivityRow {
  id: string;
  label: React.ReactNode;
  meta?: React.ReactNode;
  detail?: React.ReactNode;
  status: ActivityRowStatus;
  children?: React.ReactNode;
}

const DOT_CLASS: Record<ActivityRowStatus, string> = {
  running: "bg-primary",
  success: "bg-success",
  error: "bg-destructive",
  neutral: "bg-muted-foreground",
};

export function ActivityTimeline({ rows }: { rows: ActivityRow[] }) {
  if (rows.length === 0) return null;
  return (
    <ol className="m-0 list-none p-0">
      {rows.map((row, index) => (
        <li key={row.id} className="relative flex gap-2.5 pb-3 last:pb-0">
          {index < rows.length - 1 && (
            <span
              aria-hidden="true"
              className="absolute bottom-0 left-[4px] top-3.5 w-px bg-border-subtle"
            />
          )}
          <span className="relative z-10 mt-1.5 size-2.5 shrink-0 rounded-full bg-card ring-4 ring-card">
            <span className={cn("block size-full rounded-full", DOT_CLASS[row.status])} />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
              <span className="min-w-0 text-xs font-medium text-foreground">{row.label}</span>
              {row.meta != null && (
                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                  {row.meta}
                </span>
              )}
            </div>
            {row.detail != null && (
              <div className="break-words text-[11px] leading-5 text-muted-foreground">
                {row.detail}
              </div>
            )}
            {row.children}
          </div>
        </li>
      ))}
    </ol>
  );
}
