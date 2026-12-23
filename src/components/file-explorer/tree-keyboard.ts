import type { TreeNode } from "./tree";

export interface FlatTreeItem {
  node: TreeNode;
  depth: number;
}

export interface TreeKeyTarget {
  index: number;
  toggle?: boolean;
}

export function resolveTreeKeyTarget(
  items: readonly FlatTreeItem[],
  currentIndex: number,
  key: string,
): TreeKeyTarget | null {
  if (items.length === 0) return null;
  const index = Math.min(Math.max(currentIndex, 0), items.length - 1);
  const current = items[index];

  switch (key) {
    case "ArrowDown":
      return { index: Math.min(items.length - 1, index + 1) };
    case "ArrowUp":
      return { index: Math.max(0, index - 1) };
    case "Home":
      return { index: 0 };
    case "End":
      return { index: items.length - 1 };
    case "ArrowRight":
      if (current.node.is_dir && !current.node.expanded) return { index, toggle: true };
      if (current.node.is_dir && items[index + 1] && items[index + 1].depth > current.depth) {
        return { index: index + 1 };
      }
      return { index };
    case "ArrowLeft":
      if (current.node.is_dir && current.node.expanded) return { index, toggle: true };
      for (let i = index - 1; i >= 0; i -= 1) {
        if (items[i].depth < current.depth) return { index: i };
      }
      return { index };
    default:
      return null;
  }
}
