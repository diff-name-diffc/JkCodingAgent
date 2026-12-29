import { useSessionEvents, sessionKey } from "./hooks/use-session-queries";
import { Activity, lazy, Suspense, useRef, useReducer } from "react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Project, ProjectDeleteResult } from "./types";
import { ProjectList } from "./components/ProjectList";
import { toast } from "./components/Toast";
import { useKernelThreadStore } from "./kernel/thread-store";
import { sortProjectsByRecency } from "./lib/project-sort";
import { useUIStore } from "./stores/ui-store";
import { WindowToolbar } from "./components/shell/WindowToolbar";
import { AppRail } from "./components/shell/AppRail";
import { initialNavigation, navigate } from "./components/shell/navigation";
import { EmptyState } from "./components/ui/empty-state";
import { Button } from "./components/ui/button";
import { cn } from "./lib/cn";
import "./App.css";

const ProjectPage = lazy(() =>
  import("./components/ProjectPage").then((m) => ({ default: m.ProjectPage })),
);
const HomeChatPage = lazy(() =>
  import("./components/HomeChatPage").then((m) => ({ default: m.HomeChatPage })),
);
const ArchitectureView = lazy(() =>
  import("./components/architecture/ArchitectureView").then((m) => ({
    default: m.ArchitectureView,
  })),
);
const AppSettingsDialog = lazy(() =>
  import("./components/AppSettingsDialog").then((m) => ({ default: m.AppSettingsDialog })),
);

const PROJECTS = ["projects"] as const;

function LoadingPane() {
  return (
    <div
      className="flex h-full items-center justify-center text-sm text-muted-foreground"
      role="status"
    >
      正在打开工作区…
    </div>
  );
}

export default function App() {
  useSessionEvents();
  const client = useQueryClient();
  const [{ page, opened, hasCanvas }, dispatch] = useReducer(navigate, initialNavigation);
  const unsaved = useRef(new Set<string>());
  const settingsPage = useUIStore((s) => s.settingsPage);
  const closeSettings = useUIStore((s) => s.closeAppSettings);
  const list = useQuery({
    queryKey: PROJECTS,
    queryFn: () => invoke<Project[]>("load_projects"),
    select: sortProjectsByRecency,
    staleTime: Infinity,
  });
  const projects = list.data ?? [];
  const mounted = opened
    .map((id) => projects.find((p) => p.id === id))
    .filter((p): p is Project => p != null);
  const activeId = typeof page === "string" ? null : page.projectId;
  const space = typeof page === "string" ? page : "projects";
  function closeProject(project: Project) {
    unsaved.current.delete(project.id);
    dispatch({ close: project.id });
  }
  async function requestClose(project: Project) {
    if (
      unsaved.current.has(project.id) &&
      !(await confirm("有文件尚未保存，关闭项目可能丢失修改。", {
        title: "关闭项目？",
        kind: "warning",
      }))
    )
      return;
    closeProject(project);
  }
  const { mutate: open } = useMutation({
    scope: { id: "projects" },
    mutationFn: (project?: Project) =>
      invoke<Project | null>("open_project", { projectId: project?.id ?? null }),
    onSuccess: async (project) => {
      if (!project) return;
      await client.cancelQueries({ queryKey: PROJECTS });
      const current = client.getQueryData<Project[]>(PROJECTS);
      client.setQueryData(PROJECTS, [
        project,
        ...(current ?? []).filter((item) => item.id !== project.id),
      ]);
      if (!current) void client.invalidateQueries({ queryKey: PROJECTS });
      dispatch({ open: project.id });
    },
    onError: (error) => toast.error("无法打开项目：" + String(error)),
  });
  const { mutate: remove } = useMutation({
    scope: { id: "projects" },
    mutationFn: async (project: Project) => {
      const warning = unsaved.current.has(project.id)
        ? "当前有文件尚未保存，删除后会丢失修改。\n"
        : "";
      const ok = await confirm(
        `${warning}删除「${project.name}」及其全部会话和运行数据？项目源文件会保留。`,
        { title: "删除项目", kind: "warning" },
      );
      if (!ok) return null;
      return invoke<ProjectDeleteResult>("project_delete", { projectId: project.id });
    },
    onSuccess: (result, project) => {
      if (!result) return;
      for (const id of result.deletedSessionIds) useKernelThreadStore.getState().removeThread(id);
      client.setQueryData<Project[]>(PROJECTS, (current) =>
        current?.filter((item) => item.id !== project.id),
      );
      client.removeQueries({ queryKey: sessionKey(project.id) });
      closeProject(project);
    },
    onError: (error) => toast.error("删除项目失败：" + String(error)),
  });

  return (
    <div className="relative isolate flex h-full w-full flex-col overflow-hidden text-foreground">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{ background: "var(--ambient-light-field)" }}
      />
      <WindowToolbar space={space} project={mounted.find((p) => p.id === activeId)} />
      <div className="relative z-10 flex min-h-0 flex-1">
        <AppRail space={space} onNavigate={dispatch} />
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <Activity mode={page === "chat" ? "visible" : "hidden"}>
            <Suspense fallback={<LoadingPane />}>
              <HomeChatPage />
            </Suspense>
          </Activity>
          {page === "projects" &&
            (list.isLoading ? (
              <LoadingPane />
            ) : list.error ? (
              <EmptyState
                title="无法读取项目列表"
                description={String(list.error)}
                action={<Button onClick={() => void list.refetch()}>重试</Button>}
              />
            ) : (
              <ProjectList projects={projects} openedIds={opened} onOpen={open} onDelete={remove} />
            ))}
          {hasCanvas && (
            <div
              className={cn("absolute inset-0 flex", page !== "architecture" && "hidden")}
              inert={page !== "architecture"}
            >
              <Suspense fallback={<LoadingPane />}>
                <ArchitectureView visible={page === "architecture"} />
              </Suspense>
            </div>
          )}
          {mounted.map((project) => (
            <div
              key={project.id}
              inert={activeId !== project.id}
              className={cn(
                "absolute inset-0 flex min-w-0 overflow-hidden",
                activeId !== project.id && "hidden",
              )}
            >
              <Suspense fallback={<LoadingPane />}>
                <ProjectPage
                  project={project}
                  visible={activeId === project.id}
                  openProjects={mounted}
                  onDirtyChange={(dirty) => {
                    if (dirty) unsaved.current.add(project.id);
                    else unsaved.current.delete(project.id);
                  }}
                  onSwitchProject={open}
                  onCloseProject={requestClose}
                  onOpen={() => open()}
                />
              </Suspense>
            </div>
          ))}
        </div>
      </div>
      {settingsPage && (
        <Suspense fallback={null}>
          <AppSettingsDialog page={settingsPage} onClose={closeSettings} />
        </Suspense>
      )}
    </div>
  );
}
