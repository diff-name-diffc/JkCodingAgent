import { Fragment } from "react";
import { ChevronDown, Cpu, Settings2 } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { useUIStore } from "../../stores/ui-store";
import { saveAhaSettingsUpdate, useAhaSettings } from "../settings/use-aha-settings";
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
import {
  bindPurpose,
  conversationModels,
  entryLabel,
  isEntryAvailable,
  type ConversationPurpose,
} from "../settings/providers/model-library";

export function useConversationModel(purpose: ConversationPurpose) {
  const { settings } = useAhaSettings();
  const selection = conversationModels(settings, purpose);
  const bind = useMutation({
    mutationFn: (id: string) =>
      saveAhaSettingsUpdate((current) => {
        const entry = current.modelLibrary.find(
          (item) =>
            item.id === id &&
            item.category === selection.category &&
            isEntryAvailable(current.modelProviders ?? [], item),
        );
        if (!entry) throw new Error("所选模型已停用或不存在");
        return bindPurpose(current, purpose, entry);
      }),
  });
  return {
    ...selection,
    disabled: bind.isPending,
    onSelect: bind.mutate,
    onConfigureModel: () =>
      useUIStore
        .getState()
        .openAppSettings({ tab: "providers", providersCategory: selection.category }),
  };
}
export type ConversationModel = ReturnType<typeof useConversationModel>;

export function ModelSelector({
  models,
  groups,
  activeEntryId,
  activeLabel,
  onSelect,
  category,
  ready,
  disabled,
  onConfigureModel,
}: ConversationModel) {
  const className = "min-w-0 max-w-1/2 shrink";
  const menuLabel = category === "vision" ? "架构助手 · 视觉模型" : "聊天模型";
  if (models.length === 0 && !ready) {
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
        <span className="max-w-36 truncate">配置模型</span>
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
            "group gap-1.5 rounded-md border border-transparent px-2 text-xs font-medium text-foreground-secondary hover:border-border-subtle hover:bg-surface-hover hover:text-foreground data-[state=open]:border-border-subtle data-[state=open]:bg-surface-hover",
            className,
          )}
          aria-label={`选择模型，当前 ${activeLabel || "未配置模型"}`}
        >
          <Cpu className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 truncate">{activeLabel || "选择模型"}</span>
          <ChevronDown
            className="size-3 shrink-0 text-muted-foreground motion-safe:transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 min-w-60 overflow-y-auto chat-scroll">
        <DropdownMenuLabel>{menuLabel}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {groups.length > 0 && (
          <DropdownMenuRadioGroup value={activeEntryId ?? ""} onValueChange={onSelect}>
            {groups.map((group, index) => (
              <Fragment key={group.key}>
                {index > 0 && <DropdownMenuSeparator className="mx-0" />}
                <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                {group.models.map((entry) => (
                  <DropdownMenuRadioItem key={entry.id} value={entry.id}>
                    <span className="min-w-0 flex-1 truncate" title={entry.model}>
                      {entryLabel(entry)}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </Fragment>
            ))}
          </DropdownMenuRadioGroup>
        )}
        {models.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={onConfigureModel}>
          <Settings2 aria-hidden="true" />
          管理模型服务
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
