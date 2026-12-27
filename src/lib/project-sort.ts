import type { Project } from "../types";

/**
 * 项目按最近打开时间降序排列；同时间戳回退到中文名称序保证稳定。
 */
export function sortProjectsByRecency(projects: Project[]): Project[] {
  return [...projects].sort(
    (a, b) => b.lastOpenedAt - a.lastOpenedAt || a.name.localeCompare(b.name, "zh-Hans-CN"),
  );
}
