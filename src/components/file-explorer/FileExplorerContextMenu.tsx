import { useState, type ReactElement } from "react";
import * as Menu from "@radix-ui/react-context-menu";
import { AtSign, ClipboardCopy, ClipboardPaste, Copy, PencilLine, Trash2 } from "lucide-react";
import { copyTextToClipboard } from "../../lib/clipboard-fallback";
import { cn } from "../../lib/cn";
import { isMacPlatform } from "../../lib/keyboard-bindings";
import { toast } from "../Toast";
import type { TreeNode } from "./tree";

interface Props {
  node: TreeNode;
  relativePath: string;
  children: ReactElement;
  copy: () => void;
  paste: () => void;
  rename: () => void;
  remove: () => void;
}

async function copyPath(path: string) {
  try {
    await copyTextToClipboard(path);
  } catch (error) {
    toast.error("复制路径失败：" + String(error));
  }
}

export function FileExplorerContextMenu({
  node,
  relativePath,
  children,
  copy,
  paste,
  rename,
  remove,
}: Props) {
  const [open, setOpen] = useState(false);
  const modifier = isMacPlatform() ? "⌘" : "Ctrl+";
  return (
    <Menu.Root onOpenChange={setOpen}>
      <Menu.Trigger asChild>{children}</Menu.Trigger>
      {open && (
        <Menu.Portal>
          <Menu.Content className="chat-scroll z-popover max-h-dialog-max w-56 max-w-menu-viewport overflow-y-auto rounded-lg border border-border bg-popover backdrop-blur-glass backdrop-saturate-150 p-1.5 text-popover-foreground shadow-md">
            <Menu.Label
              className="block truncate px-2 py-2 font-mono text-xs text-muted-foreground"
              title={relativePath}
            >
              {relativePath}
            </Menu.Label>
            {(
              [
                [ClipboardCopy, node.is_dir ? "复制目录" : "复制文件", copy, modifier + "C"],
                [ClipboardPaste, "粘贴到此处", paste, modifier + "V"],
                [Copy, "复制路径", () => void copyPath(node.path)],
                [AtSign, "复制 @路径", () => void copyPath("@" + node.path)],
                [PencilLine, "重命名", rename],
                [Trash2, "删除", remove],
              ] as const
            ).map(([Icon, label, run, shortcut]) => (
              <Menu.Item
                key={label}
                onSelect={run}
                className={cn(
                  "flex min-h-control-md cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none focus:bg-muted pointer-coarse:min-h-control-touch",
                  Icon === Trash2 && "text-destructive focus:bg-destructive/10",
                )}
              >
                <Icon aria-hidden className="size-icon-md shrink-0" />
                {label}
                {shortcut && (
                  <kbd className="ms-auto text-xs text-muted-foreground">{shortcut}</kbd>
                )}
              </Menu.Item>
            ))}
          </Menu.Content>
        </Menu.Portal>
      )}
    </Menu.Root>
  );
}
