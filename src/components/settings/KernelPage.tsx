import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Activity, RefreshCw } from "lucide-react";
import type { KernelMcpServerHealth, KernelProcessStatus } from "../../types";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Section } from "./Section";

const STATUS_KEY = ["kernel", "status"] as const;

export function KernelPage() {
  const client = useQueryClient();
  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => invoke<KernelProcessStatus>("kernel_status", { autoStart: false }),
    staleTime: 0,
    retry: false,
  });
  const mcp = useMutation({
    mutationFn: () =>
      invoke<KernelMcpServerHealth[]>("kernel_check_mcp_servers", {
        threadId: null,
        projectPath: null,
      }),
    onSettled: () => client.invalidateQueries({ queryKey: STATUS_KEY }),
  });
  const restart = useMutation({
    mutationFn: () => invoke<KernelProcessStatus>("kernel_restart"),
    onSuccess: (data) => {
      client.setQueryData(STATUS_KEY, data);
      mcp.reset();
    },
  });
  const busy = status.isFetching || restart.isPending || mcp.isPending;
  const data = status.data;
  const error = restart.error ?? mcp.error ?? status.error ?? data?.lastError;

  return (
    <div className="@container space-y-6">
      <Section
        title="tnbs-agent"
        aside={
          data ? (
            <Badge variant={data.running ? "success" : "neutral"}>
              {data.running ? "运行中" : "未启动"}
            </Badge>
          ) : (
            status.isFetching && <Badge>检测中…</Badge>
          )
        }
      >
        {data && (
          <dl className="divide-y divide-border-subtle rounded-lg border border-border bg-card px-4">
            {[
              ["版本", data.serverInfo?.serverVersion],
              ["协议", data.serverInfo?.protocolVersion],
              ["进程 ID", data.pid],
              ["gRPC", data.endpoint],
              ["业务 MCP", data.mcpHttpUrl],
            ].map(([label, value]) => (
              <div key={label} className="grid items-baseline gap-1 py-3 @md:flex @md:gap-3">
                <dt className="w-24 shrink-0 text-sm text-foreground-secondary">{label}</dt>
                <dd className="min-w-0 break-all font-mono text-xs text-foreground">
                  {value || "—"}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void status.refetch()}>
            <RefreshCw aria-hidden />
            刷新状态
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => restart.mutate()}>
            {restart.isPending ? "重启中…" : "重启内核"}
          </Button>
        </div>
      </Section>
      <Section
        title="工具连接"
        description="通过内核检查内置工具和全局 MCP 服务器。"
        aside={
          <Button
            className="ms-auto"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => mcp.mutate()}
          >
            <Activity aria-hidden />
            {mcp.isPending ? "正在检查…" : "检查连接"}
          </Button>
        }
      >
        {mcp.data && (
          <ul className="space-y-2" aria-label="业务工具 MCP 连通性">
            {mcp.data.map((server) => (
              <li key={server.name} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0 break-all">{server.name}</span>
                <Badge variant={server.healthy ? "success" : "danger"}>
                  {server.healthy ? server.discoveredToolCount + " 个工具" : "连接异常"}
                </Badge>
                {server.error && (
                  <p className="w-full break-all text-xs text-destructive">{server.error}</p>
                )}
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p className="break-all text-sm text-destructive" role="alert">
            {String(error)}
          </p>
        )}
      </Section>
    </div>
  );
}
