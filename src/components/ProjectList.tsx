import { memo, useState } from "react";
import { FolderOpen, FolderPlus, SearchX, Trash2 } from "lucide-react";
import type { Project } from "../types";
import { formatRelativeTime } from "../utils/format";
import { shortenPath } from "../utils/filePaths";
import { useDebouncedValue } from "../hooks/use-debounced-value";
import { ProjectAvatar } from "./ProjectAvatar";
import { Button } from "./ui/button";
import { SearchField } from "./ui/search-field";
import { EmptyState } from "./ui/empty-state";

interface Actions {
  onOpen: (project?: Project) => void;
  onDelete: (project: Project) => void;
}

const ProjectRow = memo(function ProjectRow({
  project,
  opened,
  onOpen,
  onDelete,
}: Actions & { project: Project; opened: boolean }) {
  return (
    <li className="group flex min-w-0 items-center gap-2 px-3 motion-safe:transition-colors hover:bg-surface-hover focus-within:bg-surface-hover sm:px-4">
      <button
        type="button"
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md py-4 text-left focus-visible:outline-2 focus-visible:outline-ring sm:gap-4"
        title={project.path}
        onClick={() => onOpen(project)}
      >
        <ProjectAvatar name={project.name} size="lg" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-md font-semibold group-hover:text-link">
              {project.name}
            </span>
            {opened && (
              <span className="shrink-0 rounded-sm border border-primary-border bg-primary-soft px-1.5 py-0.5 text-2xs font-medium text-link">
                已打开
              </span>
            )}
          </span>
          <span className="mt-1 block truncate font-mono text-xs text-muted-foreground">
            {shortenPath(project.path)}
          </span>
        </span>
        <span className="hidden shrink-0 text-xs tabular-nums text-muted-foreground sm:block">
          {formatRelativeTime(new Date(project.lastOpenedAt).toISOString())}
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={"删除项目 " + project.name}
        title="删除项目"
        onClick={() => onDelete(project)}
        className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
      >
        <Trash2 aria-hidden />
      </Button>
    </li>
  );
});

export function ProjectList({
  projects,
  openedIds,
  onOpen,
  onDelete,
}: Actions & { projects: Project[]; openedIds: string[] }) {
  const [input, setInput] = useState("");
  const query = useDebouncedValue(input.trim().toLowerCase());
  const visible = query
    ? projects.filter(
        (p) => p.name.toLowerCase().includes(query) || p.path.toLowerCase().includes(query),
      )
    : projects;
  return (
    <main className="chat-scroll h-full overflow-y-auto px-4 py-8 sm:px-8 md:py-14 short-height:py-5">
      <div className="mx-auto max-w-chat-column space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="min-w-0 grow basis-32 text-2xl font-semibold tracking-tight">本地项目</h1>
          <Button className="h-control-lg" onClick={() => onOpen()}>
            <FolderPlus aria-hidden />
            打开文件夹
          </Button>
        </header>
        {projects.length ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-3">
              <h2 className="text-sm font-medium text-foreground-secondary">
                最近打开
                <span className="ms-2 tabular-nums text-muted-foreground" aria-live="polite">
                  {visible.length}
                </span>
              </h2>
              <div className="w-full sm:w-64">
                <SearchField
                  aria-label="搜索项目名称或路径"
                  placeholder="搜索名称或路径"
                  value={input}
                  onChange={setInput}
                />
              </div>
            </div>
            {visible.length ? (
              <ul className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-card backdrop-blur-glass shadow-xs">
                {visible.map((project) => (
                  <ProjectRow
                    key={project.id}
                    project={project}
                    opened={openedIds.includes(project.id)}
                    onOpen={onOpen}
                    onDelete={onDelete}
                  />
                ))}
              </ul>
            ) : (
              <EmptyState
                title="没有匹配的项目"
                icon={<SearchX />}
                action={
                  <Button variant="outline" onClick={() => setInput("")}>
                    清空搜索
                  </Button>
                }
              />
            )}
          </>
        ) : (
          <EmptyState
            icon={<FolderOpen />}
            title="还没有打开过项目"
            description="打开本地文件夹，在同一个工作区里对话、查看文件和管理 Git 变更。"
          />
        )}
      </div>
    </main>
  );
}
