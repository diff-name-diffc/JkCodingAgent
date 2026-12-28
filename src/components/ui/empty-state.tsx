import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  headingLevel = "h2",
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  headingLevel?: "h1" | "h2" | "h3" | "h4";
}) {
  const Heading = headingLevel;
  return (
    <div
      className={cn("flex flex-col items-center justify-center px-6 py-12 text-center", className)}
    >
      {icon ? (
        <div className="mb-4 flex size-11 items-center justify-center rounded-xl border border-border-subtle bg-card shadow-xs text-muted-foreground [&_svg]:size-5 [&_svg]:stroke-2">
          {icon}
        </div>
      ) : null}
      <Heading className="text-balance text-sm font-semibold text-foreground">{title}</Heading>
      {description ? (
        <p className="mt-1.5 max-w-sm text-pretty text-xs leading-5 text-muted-foreground">
          {description}
        </p>
      ) : null}
      {action ? (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>
      ) : null}
    </div>
  );
}
