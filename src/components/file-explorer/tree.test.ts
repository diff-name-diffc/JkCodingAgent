import { describe, expect, it } from "vitest";
import { missingDirectory, updatePaths, visibleTree, type FsEntry } from "./tree";

const dir = (name: string): FsEntry => ({ name, is_dir: true, path: "/root/" + name });

describe("文件树", () => {
  it("只显示当前可达目录的结果，隐藏目录使用真实路径", () => {
    const root = [dir("src"), dir(".config")];
    const data = new Map([
      ["/root", root],
      ["/root/src", [dir("src/lib")]],
      ["/root/src/lib", [dir("src/lib/child")]],
    ]);
    expect(
      visibleTree("/root", data).map(({ node, depth }) => [node.path, depth, node.expanded]),
    ).toEqual([
      ["/root/src", 0, true],
      ["/root/src/lib", 1, true],
      ["/root/src/lib/child", 2, false],
      ["/root/.config", 0, false],
    ]);
    data.delete("/root/src");
    expect(visibleTree("/root", data).map((item) => item.node.name)).toEqual(["src", ".config"]);
    data.set("/root", []);
    expect(visibleTree("/root", data)).toEqual([]);
  });
  it("父目录已刷新且不再包含该目录时才释放失效展开项", () => {
    const data = new Map<string, FsEntry[] | undefined>([["/root", undefined]]);
    expect(missingDirectory("/root/src", data)).toBe(false);
    data.set("/root", [dir("src")]);
    expect(missingDirectory("/root/src", data)).toBe(false);
    data.set("/root", [{ ...dir("src"), is_dir: false }]);
    expect(missingDirectory("/root/src", data)).toBe(true);
    data.set("/root", []);
    expect(missingDirectory("/root/src", data)).toBe(true);
  });
  it("重复返回祖先路径时不会递归展开", () => {
    const rows = visibleTree("/root", new Map([["/root", [{ ...dir("link"), path: "/root" }]]]));
    expect(rows).toHaveLength(1);
    expect(rows[0].node.expanded).toBe(false);
  });
  it("重命名与删除作用于当前目录及其子树，保留相同前缀的其他目录", () => {
    const paths = ["/a", "/a/b", "/ab"];
    expect(updatePaths(paths, "/a", "/new")).toEqual(["/new", "/new/b", "/ab"]);
    expect(updatePaths(paths, "/a", null)).toEqual(["/ab"]);
  });
});
