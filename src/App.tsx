import { lazy, Suspense, useState, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { open as openDialog, confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import type { AhaSettingsV2, Project, ProjectDeleteResult } from "./types";
import { WelcomePage } from "./components/WelcomePage";
import { toast } from "./components/Toast";
import { useKernelThreadStore } from "./kernel/thread-store";
import { normalizeThemePreference, persistThemePreference } from "./lib/theme";
import { sortProjectsByRecency } from "./lib/project-sort";
import { useUIStore } from "./stores/ui-store";
import { WindowToolbar } from "./components/shell/WindowToolbar";
import "./App.css";

const ProjectPage = lazy(() =>
  import("./components/ProjectPage").then((module) => ({ default: module.ProjectPage })),
);
const AppSettingsDialog = lazy(() =>
  import("./components/AppSettingsDialog").then((module) => ({
    default: module.AppSettingsDialog,
  })),
);

function AppPaneFallback() {
  return (
    <div
      className="flex h-full items-center justify-center bg-background text-xs text-muted-foreground"
      role="status"
    >
      加载工作区…
    </div>
  );
}

function persistProjects(projects: Project[], onError: (msg: string) => void) {
  invoke("save_projects", { projects }).catch((e: unknown) => {
    console.error(e);
    onError(`保存项目列表失败：${String(e)}`);
  });
}

function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [mountedProjectIds, setMountedProjectIds] = useState<string[]>([]);
  const [homeView, setHomeView] = useState<"projects" | "chat" | "architecture">("chat");
  const appSettingsOpen = useUIStore((s) => s.appSettingsOpen);
  const appSettingsInitialTab = useUIStore((s) => s.appSettingsInitialTab);
  const appSettingsProvidersCategory = useUIStore((s) => s.appSettingsProvidersCategory);
  const closeAppSettings = useUIStore((s) => s.closeAppSettings);

  useEffect(() => {
    invoke<AhaSettingsV2>("aha_get_settings_v2")
      .then((settings) => {
        persistThemePreference(normalizeThemePreference(settings.theme));
      })
      .catch(() => {
        // Keep initializeTheme()'s cached theme when the backend read fails.
      });
  }, []);

  const mountProject = useCallback((projectId: string) => {
    setMountedProjectIds((prev) => (prev.includes(projectId) ? prev : [...prev, projectId]));
  }, []);

  useEffect(() => {
    invoke<Project[]>("load_projects").then(setProjects).catch(console.error);
  }, []);

  async function handleOpen() {
    const selected = await openDialog({ directory: true, multiple: false });
    if (!selected) return;
    const path = selected as string;
    const name = path.split("/").pop() || path;
    const existing = projects.find((p) => p.path === path);
    const project: Project = existing
      ? { ...existing, name, lastOpenedAt: Date.now() }
      : { id: crypto.randomUUID(), name, path, lastOpenedAt: Date.now() };
    setProjects((prev) => {
      const next = [project, ...prev.filter((p) => p.id !== project.id && p.path !== path)];
      persistProjects(next, toast.error);
      return next;
    });
    setActiveProject(project);
    mountProject(project.id);
    invoke("init_project_config", { projectPath: path }).catch((e: unknown) => {
      toast.warning(`初始化项目配置失败：${String(e)}`);
    });
  }

  function handleProjectClick(project: Project) {
    const updated = { ...project, lastOpenedAt: Date.now() };
    setProjects((prev) => {
      const next = prev.map((p) => (p.id === project.id ? updated : p));
      persistProjects(next, toast.error);
      return next;
    });
    setActiveProject(updated);
    mountProject(updated.id);
    invoke("init_project_config", { projectPath: project.path }).catch((e: unknown) => {
      toast.warning(`初始化项目配置失败：${String(e)}`);
    });
  }

  function handleBack() {
    setActiveProject(null);
  }

  function handleCloseProject(target: Project) {
    setMountedProjectIds((prev) => prev.filter((id) => id !== target.id));
  }

  useLayoutEffect(() => {
    if (activeProject && !mountedProjectIds.includes(activeProject.id)) {
      const nextId = mountedProjectIds[mountedProjectIds.length - 1] ?? null;
      setActiveProject(nextId ? (projects.find((p) => p.id === nextId) ?? null) : null);
    }
  }, [activeProject, mountedProjectIds, projects]);

  async function handleDeleteProject(projectId: string) {
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    const ok = await confirm(
      `确定删除项目“${project.name}”吗？该项目下的全部会话与运行数据将一并删除。`,
      {
        title: "删除项目",
        kind: "warning",
      },
    );
    if (!ok) return;
    try {
      const result = await invoke<ProjectDeleteResult>("project_delete", { projectId });
      for (const sessionId of result.deletedSessionIds) {
        useKernelThreadStore.getState().removeThread(sessionId);
      }
    } catch (e) {
      toast.error(`删除项目失败：${String(e)}`);
      return;
    }
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    setMountedProjectIds((prev) => prev.filter((id) => id !== projectId));
    setActiveProject((prev) => (prev?.id === projectId ? null : prev));
  }

  const sortedProjects = useMemo(() => sortProjectsByRecency(projects), [projects]);
  const mountedProjects = useMemo(
    () =>
      mountedProjectIds
        .map((id) => projects.find((project) => project.id === id))
        .filter((project): project is Project => !!project),
    [mountedProjectIds, projects],
  );

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      <WindowToolbar
        activeProject={activeProject}
        homeView={homeView}
        onOpenProject={() => void handleOpen()}
      />
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0 overflow-hidden">
          {mountedProjects.map((project) => (
            <Suspense key={project.id} fallback={<AppPaneFallback />}>
              <ProjectPage
                project={project}
                visible={activeProject?.id === project.id}
                allProjects={sortedProjects}
                openProjects={mountedProjects}
                onNavigateHome={(space) => {
                  setHomeView(space);
                  handleBack();
                }}
                onSwitchProject={handleProjectClick}
                onCloseProject={handleCloseProject}
                onOpen={() => void handleOpen()}
              />
            </Suspense>
          ))}
        </div>
        {!activeProject && (
          <div className="absolute inset-0 z-10 bg-background">
            <WelcomePage
              projects={sortedProjects}
              view={homeView}
              onViewChange={setHomeView}
              onOpen={() => void handleOpen()}
              onProjectClick={handleProjectClick}
              onDeleteProject={handleDeleteProject}
            />
          </div>
        )}
      </div>

      {appSettingsOpen && (
        <Suspense fallback={null}>
          <AppSettingsDialog
            initialTab={appSettingsInitialTab}
            initialProvidersCategory={appSettingsProvidersCategory}
            onClose={closeAppSettings}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
