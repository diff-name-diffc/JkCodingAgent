import { memo } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { FileGlyph } from "../../file-icons";
import { cn } from "../../lib/cn";
import { isSystemGroupNode, type TreeNode } from "./tree";

const ROW_HEIGHT = 28;

function FileIcon({
  name,
  path,
  ext,
  isDir,
  iconName,
}: {
  name: string;
  path?: string;
  ext?: string;
  isDir: boolean;
  iconName?: string;
}) {
  if (isDir) {
    return <FileGlyph name={iconName ?? name} path={iconName ? undefined : path} isDir size={16} />;
  }
  return <FileGlyph name={name} path={path} extension={ext} size={16} />;
}

export const FileExplorerTreeItem = memo(function FileExplorerTreeItem({
  node,
  depth,
  selected,
}: {
  node: TreeNode;
  depth: number;
  selected: boolean;
}) {
  const isSystemGroup = isSystemGroupNode(node);

  return (
    <div
      className={cn(
        "flex h-full w-full items-center gap-1.5 rounded-md pr-2 text-xs transition-colors",
        selected
          ? "bg-surface-selected text-foreground font-medium"
          : "text-foreground-secondary group-hover:bg-muted group-hover:text-foreground",
        isSystemGroup && "font-semibold text-foreground",
      )}
      style={{ paddingLeft: 6 + depth * 14 }}
      title={isSystemGroup ? node.name : node.path}
    >
      <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
        {node.is_dir &&
          (node.expanded ? (
            <ChevronDown className="size-3" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3" aria-hidden="true" />
          ))}
      </span>
      <FileIcon
        name={node.name}
        path={node.path}
        ext={node.extension}
        isDir={node.is_dir}
        iconName={node.iconName}
      />
      <span className="min-w-0 flex-1 truncate">{node.name}</span>
    </div>
  );
});

export { ROW_HEIGHT };
