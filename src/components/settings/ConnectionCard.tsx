import type { ReactNode } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";

interface Props {
  name: string;
  label: string;
  summary: string;
  enabled: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onEnable?: (enabled: boolean) => void;
  onRemove?: () => void;
  extraActions?: ReactNode;
  disabled?: boolean;
  status?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}

/** 模型、SSH、MCP 共用标题、启用开关与删除入口，展开内容由各自的表单提供。 */
export function ConnectionCard({
  name,
  label,
  summary,
  enabled,
  expanded,
  onToggleExpand,
  onEnable,
  disabled,
  status,
  onRemove,
  extraActions,
  actions,
  children,
}: Props) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-lg border bg-card",
        expanded ? "border-primary/40" : "border-border",
        !enabled && "bg-muted/30",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5 p-2">
        <Button
          variant="ghost"
          aria-expanded={expanded}
          aria-label={name}
          onClick={onToggleExpand}
          className="h-auto min-h-control-md min-w-0 grow basis-32 justify-start gap-2 px-2 py-1.5 text-left"
        >
          <ChevronDown
            className={cn("text-muted-foreground", !expanded && "-rotate-90")}
            aria-hidden
          />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-foreground" title={name}>
              {name}
            </span>
            <span
              className="mt-0.5 block truncate text-xs font-normal text-muted-foreground"
              title={summary}
            >
              {summary}
            </span>
          </span>
        </Button>
        {status}
        {onEnable && (
          <Switch
            disabled={disabled}
            checked={enabled}
            onCheckedChange={onEnable}
            aria-label={(enabled ? "停用" : "启用") + " " + label}
          />
        )}
        {extraActions}
        {onRemove && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`删除 ${label}`}
            title={`删除 ${label}`}
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={onRemove}
          >
            <Trash2 aria-hidden />
          </Button>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 px-4 pb-3">{actions}</div>}
      {children}
    </div>
  );
}
