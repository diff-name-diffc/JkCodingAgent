import { lazy, Suspense, useState, useMemo } from "react";
import { ArrowUpRight, Search, FolderOpen, Plus, Trash2 } from "lucide-react";
import type { Project } from "../types";
import { formatRelativeTime, shortenPath } from "../utils";
import { ProjectAvatar } from "./ProjectAvatar";
import { AiEmptyState, AiSectionHeader } from "./ui/sci-fi-shell";
import { AppRail } from "./shell/AppRail";
import { HOME_PANE_UNMOUNTED, nextHomePaneKeepAlive } from "./home-view-state";

const HomeChatPage = lazy(() =>
  import("./HomeChatPage").then((module) => ({ default: module.HomeChatPage })),
);

const ArchitectureView = lazy(() =>
  import("./architecture/ArchitectureView").then((module) => ({
    default: module.ArchitectureView,
  })),
);

function WelcomePaneFallback() {
  return <div className="ai-home-pane ai-empty-state">加载中...</div>;
}

function WelcomeEmpty({ hasProjects, onOpen }: { hasProjects: boolean; onOpen: () => void }) {
  return (
    <AiEmptyState
      icon={<FolderOpen size={40} strokeWidth={1.2} />}
      title={hasProjects ? "没有匹配的项目" : "还没有项目"}
      description={
        hasProjects ? "试试项目名称或文件夹路径。" : "打开一个本地仓库，从熟悉的代码开始。"
      }
      action={
        !hasProjects ? (
          <button className="ai-home-primary-btn" onClick={onOpen}>
            <FolderOpen size={14} strokeWidth={2} />
            打开项目文件夹...
          </button>
        ) : undefined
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
  const [searchFocused, setSearchFocused] = useState(false);

  // 架构 pane 保活（UI-15 遗留领取）：首次切到架构视图才挂载（lazy 语义保留），
  // 此后切走仅 visibility:hidden 隐藏——Excalidraw 实例、视口 camera、撤销栈
  // 与选中态存活，切回不重建。渲染期派生 setState（React 合法模式）保证切到
  // 架构的首帧即可见，无隐藏闪烁；纯函数两态机见 home-view-state.ts。
  const archActive = view === "architecture";
  const [archKeepAlive, setArchKeepAlive] = useState(() =>
    nextHomePaneKeepAlive(HOME_PANE_UNMOUNTED, archActive),
  );
  const nextArch = nextHomePaneKeepAlive(archKeepAlive, archActive);
  if (nextArch.mounted !== archKeepAlive.mounted || nextArch.visible !== archKeepAlive.visible) {
    setArchKeepAlive(nextArch);
  }

  const filtered = useMemo(() => {
    if (!query.trim()) return projects;
    const q = query.toLowerCase();
    return projects.filter(
      (p) => p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q),
    );
  }, [projects, query]);

  return (
    <div className="ai-home-shell">
      <div className="ai-home-layout">
        <AppRail space={view} onSpaceChange={onViewChange} />

        <div className="ai-home-panes">
          {archKeepAlive.mounted && (
            <div
              className="ai-home-pane-layer"
              style={{
                visibility: archKeepAlive.visible ? "visible" : "hidden",
                pointerEvents: archKeepAlive.visible ? "auto" : "none",
                zIndex: archKeepAlive.visible ? 1 : 0,
              }}
            >
              <Suspense fallback={<WelcomePaneFallback />}>
                {/* 显式可见性：隐藏保活的架构 pane 不注册应用级快捷键，
                    避免与聊天 pane 的 MessageList 叠加触发（Mod+Shift+E）。 */}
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
            <div className="ai-home-pane ai-home-projects">
              <header className="ai-projects-heading">
                <div>
                  <p className="ai-projects-eyebrow">你的工作空间</p>
                  <h1 className="ai-projects-title">项目工作台</h1>
                  <p className="ai-projects-description">和 Agent 一起，把想法变成下一次提交。</p>
                </div>
                <div className="ai-home-search-actions">
                  <button type="button" className="ai-home-primary-btn" onClick={onOpen}>
                    <Plus size={16} strokeWidth={2} />
                    <span>打开项目</span>
                  </button>
                </div>
              </header>

              <div className="ai-home-search-row">
                <AiSectionHeader
                  title="最近打开"
                  caption={
                    query.trim()
                      ? `找到 ${filtered.length} 个结果`
                      : `${projects.length} 个本地项目`
                  }
                />
                <div className={`ai-field ai-home-search${searchFocused ? " is-focused" : ""}`}>
                  <Search
                    size={15}
                    strokeWidth={1.9}
                    color="var(--text-muted)"
                    style={{ flexShrink: 0 }}
                  />
                  <input
                    aria-label="搜索项目名称或路径"
                    placeholder="搜索项目或路径"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onFocus={() => setSearchFocused(true)}
                    onBlur={() => setSearchFocused(false)}
                  />
                </div>
              </div>

              <div className="ai-project-recent-list">
                {filtered.length === 0 ? (
                  <WelcomeEmpty hasProjects={projects.length > 0} onOpen={onOpen} />
                ) : (
                  <ul role="list" className="ai-project-recent-ul">
                    {filtered.map((p) => (
                      <li key={p.id} className="ai-project-recent-item">
                        <button
                          type="button"
                          className="ai-project-recent-row"
                          onClick={() => onProjectClick(p)}
                          title={`${p.name} · ${p.path}`}
                        >
                          <ProjectAvatar name={p.name} size={40} />
                          <span className="ai-project-recent-main">
                            <span className="ai-project-name">{p.name}</span>
                            <span className="ai-project-meta">{shortenPath(p.path)}</span>
                          </span>
                          <span className="ai-project-recent-time">
                            {formatRelativeTime(new Date(p.lastOpenedAt).toISOString())}
                          </span>
                          <span className="ai-project-recent-open" aria-hidden="true">
                            打开
                            <ArrowUpRight size={15} strokeWidth={1.8} />
                          </span>
                        </button>
                        <button
                          type="button"
                          className="ai-project-delete-btn"
                          onClick={() => onDeleteProject(p.id)}
                          title="删除项目"
                          aria-label={`删除项目 ${p.name}`}
                        >
                          <Trash2 size={14} strokeWidth={1.8} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
