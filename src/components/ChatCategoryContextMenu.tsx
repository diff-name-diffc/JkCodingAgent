import * as ContextMenu from "@radix-ui/react-context-menu";
import { Pencil, Trash2 } from "lucide-react";
import type React from "react";
import type { ChatCategory } from "../types";

interface ChatCategoryContextMenuProps {
  category: ChatCategory;
  children: React.ReactNode;
  onRename: () => void;
  onDelete: () => void;
}

const ITEM_CLASS =
  "relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-xs leading-5 outline-none transition-colors focus:bg-muted focus:text-foreground";

export function ChatCategoryContextMenu({
  children,
  onRename,
  onDelete,
}: ChatCategoryContextMenuProps) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="z-popover min-w-40 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md animate-fade-in">
          <ContextMenu.Item onSelect={onRename} className={ITEM_CLASS}>
            <Pencil className="size-3.5" aria-hidden="true" /> 重命名
          </ContextMenu.Item>
          <ContextMenu.Separator className="-mx-1 my-1 h-px bg-border-subtle" />
          <ContextMenu.Item
            onSelect={onDelete}
            className={`${ITEM_CLASS} text-destructive focus:text-destructive`}
          >
            <Trash2 className="size-3.5" aria-hidden="true" /> 删除分类
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
