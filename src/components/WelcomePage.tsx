import { lazy, Suspense, useDeferredValue, useMemo, useState } from "react";
import { ArrowUpRight, FolderOpen, FolderPlus, Search, SearchX, Trash2, X } from "lucide-react";
import type { Project } from "../types";
import { formatRelativeTime } from "../utils/format";
import { shortenPath } from "../utils/filePaths";
import { cn } from "../lib/cn";
import { ProjectAvatar } from "./ProjectAvatar";
import { AppRail } from "./shell/AppRail";
import { KEEP_ALIVE_PANE_CLOSED, nextKeepAlivePaneState } from "../lib/keep-alive-pane";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { EmptyState } from "./ui/empty-state";

const HomeChatPage = lazy(() =>
  import("./HomeChatPage").then((module) => ({ default: module.HomeChatPage })),
);
const ArchitectureView = lazy(() =>
  import("./architecture/ArchitectureView").then((module) => ({
    default: module.ArchitectureView,
  })),
);

function WelcomePaneFallback() {
  return (
    <div
      className="flex h-full flex-1 items-center justify-center bg-background text-xs text-muted-foreground"
      role="status"
    >
      加载中…
    </div>
  );
}

function ProjectListEmpty({
  hasProjects,
  query,
  onClear,
  onOpen,
}: {
  hasProjects: boolean;
  query: string;
  onClear: () => void;
  onOpen: () => void;
}) {
  if (hasProjects) {
    return (
      <EmptyState
        className="rounded-xl border border-dashed border-border bg-card/60"
        icon={<SearchX />}
        title="没有匹配的项目"
        description={`未找到名称或路径包含“${query}”的项目。`}
        headingLevel="h3"
        action={
          <Button variant="outline" size="sm" onClick={onClear}>
            清除搜索
          </Button>
        }
      />
    );
  }
  return (
    <EmptyState
      className="rounded-xl border border-dashed border-border bg-card/60 py-16"
      icon={<FolderOpen />}
      title="还没有本地项目"
      description="打开一个 Git 仓库或本地文件夹，开始与 Agent 协作。"
      headingLevel="h3"
      action={
        <Button onClick={onOpen}>
          <FolderPlus aria-hidden="true" />
          打开项目文件夹
        </Button>
      }
    />
  );
}

export function WelcomePage({
  projects,
  view,
  onViewChange,
  onOpen,
  onProjectClick,
  onDeleteProject,
}: {
  projects: Project[];
  view: "projects" | "chat" | "architecture";
  onViewChange: (view: "projects" | "chat" | "architecture") => void;
  onOpen: () => void;
  onProjectClick: (p: Project) => void;
  onDeleteProject: (projectId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);

  const archActive = view === "architecture";
  const [archKeepAlive, setArchKeepAlive] = useState(() =>
    nextKeepAlivePaneState(KEEP_ALIVE_PANE_CLOSED, archActive ? "open" : "hide"),
  );
  const nextArch = nextKeepAlivePaneState(archKeepAlive, archActive ? "open" : "hide");
  if (nextArch.mounted !== archKeepAlive.mounted || nextArch.visible !== archKeepAlive.visible) {
    setArchKeepAlive(nextArch);
  }

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) => p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q),
    );
  }, [projects, deferredQuery]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      <div className="flex min-h-0 min-w-0 flex-1">
        <AppRail space={view} onSpaceChange={onViewChange} />

        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {archKeepAlive.mounted && (
            <div
              className={cn(
                "absolute inset-0 flex min-h-0 min-w-0",
                archKeepAlive.visible ? "visible z-10" : "invisible z-0 pointer-events-none",
              )}
            >
              <Suspense fallback={<WelcomePaneFallback />}>
                <ArchitectureView visible={archKeepAlive.visible} />
              </Suspense>
            </div>
          )}

          {view === "chat" && (
            <Suspense fallback={<WelcomePaneFallback />}>
              <HomeChatPage />
            </Suspense>
          )}

          {view === "projects" && (
            <main className="min-w-0 flex-1 overflow-y-auto bg-background px-4 py-6 sm:px-6 sm:py-8 lg:px-10 short-height:py-4">
              <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
                <header className="flex flex-wrap items-end justify-between gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <p className="text-xs font-medium text-primary">工作空间</p>
                    <h1 className="text-balance text-2xl font-semibold tracking-tight text-foreground">
                      本地项目
                    </h1>
                    <p className="text-xs leading-5 text-muted-foreground">
                      打开本地仓库，在独立工作台中查看文件、Git 变更并与 Agent 协作。
                    </p>
                  </div>
                  <Button size="lg" onClick={onOpen}>
                    <FolderPlus aria-hidden="true" />
                    打开项目文件夹
                  </Button>
                </header>

                <section aria-labelledby="recent-projects-heading" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <h2
                        id="recent-projects-heading"
                        className="text-sm font-semibold text-foreground"
                      >
                        最近打开
                      </h2>
                      <Badge variant="neutral" className="tabular-nums">
                        {query.trim() ? `${filtered.length} / ${projects.length}` : projects.length}
                      </Badge>
                    </div>
                    <div className="relative flex h-control-lg pointer-coarse:h-12 w-full min-w-0 items-center rounded-md border border-control-border bg-input px-2.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring sm:w-72">
                      <Search
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <input
                        aria-label="搜索项目名称或路径"
                        placeholder="搜索名称或路径"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape" && query) {
                            event.preventDefault();
                            setQuery("");
                          }
                        }}
                        className="h-full min-w-0 flex-1 bg-transparent px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground"
                      />
                      {query && (
                        <button
                          type="button"
                          aria-label="清除项目搜索"
                          onClick={() => setQuery("")}
                          className="flex size-control-xs pointer-coarse:size-control-touch shrink-0 items-center justify-center rounded-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <X className="size-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="sr-only" aria-live="polite">
                    当前显示 {filtered.length} 个项目
                  </p>

                  {filtered.length === 0 ? (
                    <ProjectListEmpty
                      hasProjects={projects.length > 0}
                      query={query.trim()}
                      onClear={() => setQuery("")}
                      onOpen={onOpen}
                    />
                  ) : (
                    <ul className="grid list-none grid-cols-1 gap-3 p-0 md:grid-cols-2">
                      {filtered.map((p) => (
                        <li
                          key={p.id}
                          className="group relative min-w-0 rounded-xl border border-border-subtle bg-card transition-colors hover:border-primary-border hover:shadow-sm"
                        >
                          <button
                            type="button"
                            className="flex w-full min-w-0 flex-col rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            onClick={() => onProjectClick(p)}
                            title={p.path}
                          >
                            <span className="flex w-full min-w-0 items-start gap-3 p-4 pb-3 pr-12">
                              <ProjectAvatar name={p.name} size="lg" />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-semibold text-foreground">
                                  {p.name}
                                </span>
                                <span className="mt-1 block truncate font-mono text-2xs text-muted-foreground">
                                  {shortenPath(p.path)}
                                </span>
                              </span>
                            </span>
                            <span className="flex w-full items-center justify-between border-t border-border-subtle px-4 py-2.5 text-2xs text-muted-foreground">
                              <span className="tabular-nums">
                                {formatRelativeTime(new Date(p.lastOpenedAt).toISOString())}
                              </span>
                              <span className="inline-flex items-center gap-1 font-medium text-primary">
                                进入工作台
                                <ArrowUpRight className="size-3" aria-hidden="true" />
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            className="absolute right-2.5 top-2.5 pointer-coarse:top-1 pointer-coarse:right-1 flex size-control-sm pointer-coarse:size-control-touch items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            onClick={() => onDeleteProject(p.id)}
                            title="删除项目"
                            aria-label={`删除项目 ${p.name}`}
                          >
                            <Trash2 className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </main>
          )}
        </div>
      </div>
    </div>
  );
}
