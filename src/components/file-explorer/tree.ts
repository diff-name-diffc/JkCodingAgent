import { fileDir, isSameOrChildPath, replacePathPrefix } from "../../utils/filePaths";

export interface FsEntry {
  name: string;
  path: string;
  is_dir: boolean;
  extension?: string;
}

export interface TreeNode extends FsEntry {
  expanded: boolean;
}

export interface FlatTreeItem {
  node: TreeNode;
  depth: number;
}

/** 只走根目录可达的条目。收起或删除父目录后，迟到的子查询不会重新展开它。 */
export function visibleTree(root: string, directories: ReadonlyMap<string, FsEntry[] | undefined>) {
  const rows: FlatTreeItem[] = [];
  const visited = new Set([root]);
  function visit(path: string, depth: number) {
    for (const file of directories.get(path) ?? []) {
      const expanded = file.is_dir && directories.has(file.path) && !visited.has(file.path);
      rows.push({ node: { ...file, expanded }, depth });
      if (expanded) {
        visited.add(file.path);
        visit(file.path, depth + 1);
      }
    }
  }
  visit(root, 0);
  return rows;
}

// 读子目录失败不等同于目录消失。只有上级的最新列表确认移除后才收起。
export function missingDirectory(
  path: string,
  directories: ReadonlyMap<string, FsEntry[] | undefined>,
) {
  const parent = directories.get(fileDir(path) || "/");
  return parent !== undefined && !parent.some((child) => child.path === path && child.is_dir);
}

export function updatePaths(paths: string[], from: string, to: string | null) {
  return to === null
    ? paths.filter((path) => !isSameOrChildPath(from, path))
    : paths.map((path) => replacePathPrefix(path, from, to));
}
