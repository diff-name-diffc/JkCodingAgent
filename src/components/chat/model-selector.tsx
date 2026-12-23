import { ChevronDown, Cpu, Settings2 } from "lucide-react";
import type { ModelLibraryEntry } from "../../types";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { entryLabel } from "../settings/providers/model-library";

export interface ModelSelectorProps {
  models: ModelLibraryEntry[];
  activeEntryId?: string;
  activeLabel?: string;
  onSelect: (entryId: string) => void;
  menuLabel?: string;
  className?: string;
  disabled?: boolean;
  onConfigureModel: () => void;
}

export function ModelSelector({
  models,
  activeEntryId,
  activeLabel,
  onSelect,
  menuLabel = "聊天模型",
  className,
  disabled,
  onConfigureModel,
}: ModelSelectorProps) {
  if (models.length === 0) {
    return (
      <Button
        variant="outline"
        size="sm"
        onClick={onConfigureModel}
        className={cn(
          "gap-1.5 border-dashed border-warning/50 bg-warning/10 text-warning hover:bg-warning/15",
          className,
        )}
        aria-label="尚未配置可用模型，前往设置"
        title="尚未配置可用模型，点击前往设置"
      >
        <Settings2 className="size-3.5" aria-hidden="true" />
        <span className="max-w-[140px] truncate">配置模型</span>
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          className={cn(
            "group h-7 max-w-[220px] gap-1.5 rounded-md px-2 text-xs font-medium text-foreground-secondary hover:text-foreground data-[state=open]:bg-muted",
            className,
          )}
          aria-label={`选择模型，当前 ${activeLabel || "未配置模型"}`}
        >
          <Cpu className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 truncate">{activeLabel || "选择模型"}</span>
          <ChevronDown
            className="size-3 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[230px]">
        <DropdownMenuLabel>{menuLabel}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={activeEntryId} onValueChange={onSelect}>
          {models.map((entry) => (
            <DropdownMenuRadioItem key={entry.id} value={entry.id}>
              <span className="min-w-0 flex-1 truncate">{entryLabel(entry)}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onConfigureModel}>
          <Settings2 aria-hidden="true" />
          管理模型服务
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
