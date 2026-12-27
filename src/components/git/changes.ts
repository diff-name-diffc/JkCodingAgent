export interface GitFileChange {
  path: string;
  status: string;
  staged: boolean;
  origin_path?: string | null;
}

const sections = ["已暂存", "未暂存", "未跟踪"] as const;
export type SectionName = (typeof sections)[number];
interface Heading {
  label: SectionName;
  files: GitFileChange[];
}

export function changeRows(files: GitFileChange[], collapsed: ReadonlySet<SectionName>) {
  const groups: Record<SectionName, GitFileChange[]> = { 已暂存: [], 未暂存: [], 未跟踪: [] };
  const paths = new Set<string>();
  for (const file of files) {
    const section = file.staged ? "已暂存" : file.status === "?" ? "未跟踪" : "未暂存";
    groups[section].push(file);
    paths.add(file.path);
  }
  const rows: (Heading | GitFileChange)[] = [];
  for (const label of sections) {
    const items = groups[label];
    if (items.length) {
      rows.push({ label, files: items });
      if (!collapsed.has(label)) rows.push(...items);
    }
  }
  return { rows, staged: groups.已暂存.length, total: paths.size };
}
