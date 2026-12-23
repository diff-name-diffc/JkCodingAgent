import { describe, expect, it } from "vitest";
import { resolveTreeKeyTarget, type FlatTreeItem } from "./tree-keyboard";
import type { TreeNode } from "./tree";

function item(path: string, depth: number, isDir = false, expanded = false): FlatTreeItem {
  const node: TreeNode = {
    name: path.split("/").pop() ?? path,
    path,
    is_dir: isDir,
    children: null,
    expanded,
  };
  return { node, depth };
}

describe("resolveTreeKeyTarget", () => {
  const items = [
    item("a", 0, true, true),
    item("a/b", 1, true, true),
    item("a/b/c", 2),
    item("d", 0, true, false),
  ];

  it("上下/Home/End 在可见行内移动并夹取边界", () => {
    expect(resolveTreeKeyTarget(items, 0, "ArrowDown")).toEqual({ index: 1 });
    expect(resolveTreeKeyTarget(items, 0, "ArrowUp")).toEqual({ index: 0 });
    expect(resolveTreeKeyTarget(items, 3, "End")).toEqual({ index: 3 });
    expect(resolveTreeKeyTarget(items, 3, "Home")).toEqual({ index: 0 });
    expect(resolveTreeKeyTarget([], 0, "ArrowDown")).toBeNull();
  });

  it("ArrowRight 展开收起目录或进入首个可见子项", () => {
    expect(resolveTreeKeyTarget(items, 3, "ArrowRight")).toEqual({ index: 3, toggle: true });
    expect(resolveTreeKeyTarget(items, 0, "ArrowRight")).toEqual({ index: 1 });
    expect(resolveTreeKeyTarget(items, 2, "ArrowRight")).toEqual({ index: 2 });
  });

  it("ArrowLeft 优先收起展开目录，否则跳到直接父级", () => {
    expect(resolveTreeKeyTarget(items, 1, "ArrowLeft")).toEqual({ index: 1, toggle: true });
    expect(resolveTreeKeyTarget(items, 2, "ArrowLeft")).toEqual({ index: 1 });
  });
});
