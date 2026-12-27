import { useUIStore } from "../../stores/ui-store";
import { GitBranch, Loader2, Settings, X } from "lucide-react";
import type { McpStatus } from "../../types";
import { getMcpConnectionStatus } from "../../hooks/use-mcp-status";
import { hexWithAlpha } from "../../lib/hex-alpha";
import { resolveCategoryIcon } from "../../lib/category-icon";
import { StatusPill } from "../detail/StatusPill";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

interface CommonHeaderProps {
  isLoading: boolean;
  isStopping?: boolean;
  mcpStatus: McpStatus | null;
  mcpChecking: boolean;
  onOpenMcpStatus?: () => void;
}

function RunStateIndicator({
  isLoading,
  isStopping,
}: {
  isLoading: boolean;
  isStopping?: boolean;
}) {
  if (isStopping) {
    return (
      <Badge variant="warning" role="status">
        <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        停止中
      </Badge>
    );
  }
  if (isLoading) {
    return (
      <Badge variant="primary" role="status">
        <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        运行中
      </Badge>
    );
  }
  return null;
}

function McpStatusButton({
  mcpStatus,
  mcpChecking,
  onOpen,
  title,
}: {
  mcpStatus: McpStatus | null;
  mcpChecking: boolean;
  onOpen?: () => void;
  title: string;
}) {
  if (!onOpen) return null;
  const status = getMcpConnectionStatus(mcpStatus, mcpChecking);
  return (
    <button
      type="button"
      className="inline-flex h-control-sm pointer-coarse:min-h-control-touch shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      onClick={onOpen}
      title={title}
    >
      <span>MCP</span>
      <StatusPill domain="connection" status={status} />
    </button>
  );
}

export interface ChatHeaderCategory {
  id: string;
  name: string;
  icon: string;
  color: string;
}

function CategoryBadge({ category }: { category: ChatHeaderCategory }) {
  const Icon = resolveCategoryIcon(category.icon);
  const tint = hexWithAlpha(category.color, "18");
  const border = hexWithAlpha(category.color, "45");
  const style = tint && border ? { background: tint, borderColor: border } : undefined;
  return (
    <Badge
      variant="outline"
      className="max-w-24 gap-1 px-2 font-medium text-foreground @md:max-w-40"
      style={style}
      title={`当前分类：${category.name}`}
    >
      <Icon strokeWidth={2} aria-hidden="true" />
      <span className="truncate">{category.name}</span>
    </Badge>
  );
}

function SettingsAction() {
  const openAppSettings = useUIStore((s) => s.openAppSettings);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="打开应用设置"
          onClick={() => openAppSettings()}
        >
          <Settings aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">应用设置</TooltipContent>
    </Tooltip>
  );
}

export function PlainChatHeader({
  title,
  category,
  isLoading,
  isStopping,
  mcpStatus,
  mcpChecking,
  onOpenMcpStatus,
}: CommonHeaderProps & { title: string | null; category?: ChatHeaderCategory | null }) {
  const displayTitle = title?.trim() || "新对话";
  return (
    <header className="@container px-4 sm:px-6">
      <div className="flex min-h-14 flex-wrap items-center gap-x-2.5 gap-y-1 py-2 @md:flex-nowrap">
        <div className="flex min-w-0 grow basis-32 items-center gap-2.5 @md:basis-auto">
          {category && <CategoryBadge category={category} />}
          <h1
            className="min-w-0 truncate text-sm font-semibold text-foreground"
            title={displayTitle}
          >
            {displayTitle}
          </h1>
        </div>
        <RunStateIndicator isLoading={isLoading} isStopping={isStopping} />
        <div className="ms-auto flex shrink-0 items-center gap-1">
          <McpStatusButton
            mcpStatus={mcpStatus}
            mcpChecking={mcpChecking}
            onOpen={onOpenMcpStatus}
            title="查看全局 MCP 状态"
          />
          <SettingsAction />
        </div>
      </div>
    </header>
  );
}

export function ProjectChatHeader({
  sessionTitle,
  projectName,
  branchName,
  isLoading,
  isStopping,
  mcpStatus,
  mcpChecking,
  onOpenMcpStatus,
  onClosePanel,
}: CommonHeaderProps & {
  sessionTitle: string | null;
  projectName?: string | null;
  branchName?: string | null;
  onClosePanel?: () => void;
}) {
  const displayTitle = sessionTitle?.trim() || "新会话";
  return (
    <header className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 sm:px-5">
      <div className="min-w-0 grow basis-48">
        <div className="flex min-w-0 items-center gap-2">
          <h1
            className="min-w-0 truncate text-sm font-semibold text-foreground"
            title={displayTitle}
          >
            {displayTitle}
          </h1>
          <RunStateIndicator isLoading={isLoading} isStopping={isStopping} />
        </div>
        {(projectName || branchName) && (
          <div className="mt-0.5 flex min-w-0 items-center gap-2 text-2xs text-muted-foreground">
            {projectName && <span className="max-w-40 truncate">{projectName}</span>}
            {branchName && (
              <span
                className="inline-flex max-w-48 items-center gap-1 truncate rounded-xs bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground-secondary"
                title={`当前分支：${branchName}`}
              >
                <GitBranch className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{branchName}</span>
              </span>
            )}
          </div>
        )}
      </div>
      <div className="ms-auto flex flex-wrap items-center justify-end gap-1">
        <McpStatusButton
          mcpStatus={mcpStatus}
          mcpChecking={mcpChecking}
          onOpen={onOpenMcpStatus}
          title="查看 MCP 状态"
        />
        <SettingsAction />
        {onClosePanel && (
          <Button variant="ghost" size="icon-sm" aria-label="关闭会话面板" onClick={onClosePanel}>
            <X aria-hidden="true" />
          </Button>
        )}
      </div>
    </header>
  );
}
