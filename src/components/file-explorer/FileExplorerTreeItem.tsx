import { memo } from "react";
import { ChevronRight } from "lucide-react";
import { FileGlyph } from "../../file-icons";
import { cn } from "../../lib/cn";
import type { FlatTreeItem } from "./tree";

export const FileExplorerTreeItem = memo(function FileExplorerTreeItem({
  node,
  depth,
  selected,
}: FlatTreeItem & { selected: boolean }) {
  return (
    <div
      className={cn(
        "flex h-full min-w-0 grow items-center gap-1.5 rounded-md pr-2 text-xs",
        selected
          ? "bg-surface-selected font-medium text-foreground"
          : "text-foreground-secondary group-hover:bg-muted group-hover:text-foreground",
      )}
      style={{ paddingInlineStart: `calc(var(--space-1-5) + ${depth} * var(--space-2))` }}
      title={node.path}
    >
      <ChevronRight
        className={cn(
          "size-icon-xs shrink-0 text-muted-foreground",
          !node.is_dir && "invisible",
          node.expanded && "rotate-90",
        )}
        aria-hidden
      />
      <FileGlyph name={node.name} path={node.path} extension={node.extension} isDir={node.is_dir} />
      <span className="truncate">{node.name}</span>
    </div>
  );
});
