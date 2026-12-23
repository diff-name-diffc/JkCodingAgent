import { lazy, Suspense } from "react";
import type { McpStatus } from "../../types";

const McpStatusDialog = lazy(() =>
  import("../McpStatusDialog").then((module) => ({ default: module.McpStatusDialog })),
);

interface ProjectOverlaysProps {
  showMcpStatus: boolean;
  mcpStatus: McpStatus | null;
  mcpChecking: boolean;
  mcpUpdatingServer: string | null;
  onCloseMcpStatus: () => void;
  onRefreshMcpStatus: () => void;
  onToggleMcpServer: (serverName: string, enabled: boolean) => void;
}

export function ProjectOverlays({
  showMcpStatus,
  mcpStatus,
  mcpChecking,
  mcpUpdatingServer,
  onCloseMcpStatus,
  onRefreshMcpStatus,
  onToggleMcpServer,
}: ProjectOverlaysProps) {
  if (!showMcpStatus) return null;
  return (
    <Suspense fallback={null}>
      <McpStatusDialog
        scope="project"
        status={mcpStatus}
        checking={mcpChecking}
        updatingServer={mcpUpdatingServer}
        onRefresh={onRefreshMcpStatus}
        onToggleServerEnabled={onToggleMcpServer}
        onClose={onCloseMcpStatus}
      />
    </Suspense>
  );
}
