import { Check, ChevronsUpDown, FolderPlus, PanelLeftClose, X } from "lucide-react";
import type { ReactNode } from "react";
import type { Project } from "../../types";
import { useSplitter } from "../../hooks/use-splitter";
import { DEFAULT_CHROME } from "../project/workspace-budget";
import { CONTEXT_TABS, DEFAULT_WORKSPACE_PREFS, type ContextTab } from "../project/workspace-prefs";
import { ProjectAvatar } from "../ProjectAvatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { Button } from "../ui/button";

const labels: Record<ContextTab, string> = {
  sessions: "会话",
  files: "文件",
  changes: "变更",
  history: "历史",
};

interface Props {
  project: Project;
  openProjects: Project[];
  activeTab: ContextTab;
  onTabChange: (tab: ContextTab) => void;
  width: number;
  onWidthCommit: (width: number) => void;
  onSwitchProject: (project: Project) => void;
  onCloseProject: (project: Project) => void;
  onOpenProject: () => void;
  onCollapse: () => void;
  overlay: boolean;
  children: ReactNode;
}

export function ContextNav({
  project,
  openProjects,
  activeTab,
  onTabChange,
  width,
  onWidthCommit,
  onSwitchProject,
  onCloseProject,
  onOpenProject,
  onCollapse,
  overlay,
  children,
}: Props) {
  const { value, separator } = useSplitter({
    orientation: "vertical",
    mode: "px",
    ariaLabel: "调整项目导航宽度",
    getValue: () => width,
    getBounds: () => ({ min: DEFAULT_CHROME.navMin, max: DEFAULT_CHROME.navMax }),
    getDefaultValue: () => DEFAULT_WORKSPACE_PREFS.contextNavWidth,
    onCommit: onWidthCommit,
  });
  return (
    <aside
      aria-label="项目导航"
      style={overlay ? undefined : { width: value }}
      className="relative flex h-full min-h-0 shrink-0 flex-col border-r border-border-subtle bg-sidebar backdrop-blur-glass backdrop-saturate-150"
    >
      <div className="flex min-h-12 shrink-0 items-center gap-1 border-b border-border-subtle px-2 py-1.5 pointer-coarse:min-h-14">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="min-w-0 flex-1 justify-start px-2"
              title={project.path}
              aria-label={`切换项目，当前 ${project.name}`}
            >
              <ProjectAvatar name={project.name} size="sm" />
              <span className="truncate font-semibold">{project.name}</span>
              <ChevronsUpDown className="ms-auto text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-60">
            <DropdownMenuLabel>已打开项目</DropdownMenuLabel>
            {openProjects.map((item) => (
              <div role="presentation" key={item.id} className="flex items-center">
                <DropdownMenuItem
                  className="min-w-0 flex-1"
                  title={item.path}
                  onSelect={() => onSwitchProject(item)}
                >
                  <span className="max-w-44 truncate">{item.name}</span>
                  {item.id === project.id && <Check className="ms-auto text-primary" />}
                </DropdownMenuItem>
                <DropdownMenuItem
                  aria-label={"关闭项目 " + item.name}
                  title={"关闭项目 " + item.name}
                  onSelect={() => onCloseProject(item)}
                >
                  <X />
                </DropdownMenuItem>
              </div>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onOpenProject}>
              <FolderPlus />
              打开项目
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          size="icon"
          variant="ghost"
          onClick={onCollapse}
          aria-label="收起导航"
          title="收起导航"
        >
          <PanelLeftClose />
        </Button>
      </div>
      <Tabs
        value={activeTab}
        onValueChange={(value) => onTabChange(value as ContextTab)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabsList
          aria-label="项目视图"
          className="mx-2 mt-2 mb-1 grid shrink-0 grid-cols-4 gap-0.5"
        >
          {CONTEXT_TABS.map((tab) => (
            <TabsTrigger key={tab} value={tab} className="h-full px-1">
              {labels[tab]}
            </TabsTrigger>
          ))}
        </TabsList>
        {CONTEXT_TABS.map((tab) => (
          <TabsContent
            key={tab}
            value={tab}
            className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
          >
            {activeTab === tab && children}
          </TabsContent>
        ))}
      </Tabs>
      {!overlay && (
        <div
          {...separator}
          className="absolute inset-y-0 right-0 z-10 w-1.5 cursor-col-resize touch-none select-none hover:bg-primary/30 focus-visible:outline-2 focus-visible:outline-ring active:bg-primary/40"
        />
      )}
    </aside>
  );
}
