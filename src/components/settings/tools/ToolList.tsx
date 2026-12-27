import { memo, useState } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { cn } from "../../../lib/cn";
import { Button } from "../../ui/button";
import { Badge } from "../../ui/badge";

interface ToolRowProps {
  name: string;
  description: string;
  checked: boolean;
  onToggle: (name: string) => void;
}

export const ToolOptionRow = memo(function ToolOptionRow({
  name,
  description,
  checked,
  onToggle,
}: ToolRowProps) {
  return (
    <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-muted/50 focus-within:bg-muted/50">
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0"
        aria-label={name}
        checked={checked}
        onChange={() => onToggle(name)}
      />
      <span className="flex min-w-0 flex-col gap-1">
        <code
          className={cn(
            "break-all font-mono text-xs font-medium",
            checked ? "text-primary" : "text-foreground",
          )}
        >
          {name}
        </code>
        <span className="break-words text-xs leading-5 text-foreground-secondary">
          {description || "暂无描述"}
        </span>
      </span>
    </label>
  );
});

export function ToolList({
  title,
  hint,
  icon: Icon,
  count,
  total,
  openInitially,
  onToggleAll,
  children,
}: {
  title: string;
  hint: string;
  icon: LucideIcon;
  count: number;
  total: number;
  openInitially: boolean;
  onToggleAll?: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(openInitially);
  const full = count === total;
  return (
    <section
      className={cn(
        "min-w-0 overflow-hidden rounded-lg border bg-card",
        open ? "border-primary-border" : "border-border-subtle",
      )}
    >
      <div className={cn("flex items-center gap-1 pe-2", open && "bg-muted/50")}>
        <button
          type="button"
          className="flex min-w-0 grow cursor-pointer items-center gap-2.5 rounded-md p-3 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span
            className={cn(
              "flex size-control-md shrink-0 items-center justify-center rounded-md",
              count ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground",
            )}
          >
            <Icon className="size-icon-md" aria-hidden />
          </span>
          <span className="flex min-w-0 grow flex-col gap-0.5">
            <span className="break-all text-sm font-medium text-foreground">{title}</span>
            <span className="hidden break-words text-xs text-muted-foreground @md:block">
              {hint}
            </span>
          </span>
          <Badge
            variant={count ? "primary" : "neutral"}
            className="tabular-nums"
            aria-label={`已启用 ${count} 项，共 ${total} 项`}
          >
            {count} / {total}
          </Badge>
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
              open && "rotate-90",
            )}
            aria-hidden
          />
        </button>
        {onToggleAll && (
          <Button
            variant="ghost"
            size="sm"
            className="px-2"
            aria-label={`${full ? "停用" : "启用"}整组${title}`}
            onClick={onToggleAll}
          >
            {full ? "停用" : "全选"}
          </Button>
        )}
      </div>
      {open && (
        <div className="divide-y divide-border-subtle border-t border-border-subtle">
          {children}
        </div>
      )}
    </section>
  );
}
