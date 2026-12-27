import * as ContextMenu from "@radix-ui/react-context-menu";
import { useEffect } from "react";
import type React from "react";
import { FileGlyph } from "../../file-icons";
import { cn } from "../../lib/cn";
import type { TreeNode } from "./tree";
import type { FileContextActionGroup } from "./fileContextActions";

function FileExplorerContextMenuContent({
  node,
  relativePath,
  groups,
}: {
  node: TreeNode;
  relativePath: string;
  groups: FileContextActionGroup[];
}) {
  return (
    <ContextMenu.Content className="z-popover w-56 max-w-menu-viewport rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-md animate-fade-in">
      <div className="mb-1 flex items-center gap-2.5 rounded-lg bg-muted/60 px-2.5 py-2">
        <span className="shrink-0">
          <FileGlyph
            name={node.name}
            path={node.path}
            extension={node.extension}
            isDir={node.is_dir}
            className="size-icon-lg"
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-foreground">{node.name}</span>
          <span className="mt-0.5 line-clamp-2 break-all font-mono text-2xs leading-3.5 text-muted-foreground">
            {relativePath}
          </span>
        </span>
      </div>

      {groups.map((group, groupIndex) => (
        <div key={group.id}>
          {groupIndex > 0 && <ContextMenu.Separator className="-mx-1 my-1 h-px bg-border-subtle" />}
          {group.label && (
            <ContextMenu.Label className="px-2.5 py-1 text-2xs font-medium text-muted-foreground">
              {group.label}
            </ContextMenu.Label>
          )}
          {group.items.map((item) => {
            const Icon = item.icon;
            return (
              <ContextMenu.Item
                key={item.id}
                className={cn(
                  "flex cursor-pointer select-none items-start gap-2 rounded-md px-2 py-1.5 text-xs outline-none transition-colors focus:bg-muted focus:text-foreground",
                  item.tone === "danger" && "text-destructive focus:text-destructive",
                )}
                onSelect={() => {
                  void item.onSelect();
                }}
              >
                <Icon
                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block leading-4">{item.label}</span>
                  {item.caption && (
                    <span className="mt-0.5 block text-2xs leading-3.5 text-muted-foreground">
                      {item.caption}
                    </span>
                  )}
                </span>
              </ContextMenu.Item>
            );
          })}
        </div>
      ))}
    </ContextMenu.Content>
  );
}

export function FileExplorerContextMenu({
  open,
  onOpenChange,
  node,
  relativePath,
  groups,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  node: TreeNode | null;
  relativePath: string;
  groups: FileContextActionGroup[];
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (open && !node) onOpenChange(false);
  }, [open, node, onOpenChange]);

  return (
    <ContextMenu.Root open={open && Boolean(node)} onOpenChange={onOpenChange}>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      {node && (
        <ContextMenu.Portal>
          <FileExplorerContextMenuContent node={node} relativePath={relativePath} groups={groups} />
        </ContextMenu.Portal>
      )}
    </ContextMenu.Root>
  );
}
