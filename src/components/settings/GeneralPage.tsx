import { useEffect, useId, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertCircle, Check, CheckCircle2, Cpu, Monitor, Moon, RefreshCw, Sun } from "lucide-react";
import type { KernelMcpServerHealth, KernelProcessStatus } from "../../types";
import {
  normalizeThemePreference,
  persistThemePreference,
  type ThemePreference,
} from "../../lib/theme";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { useAhaSettings } from "./use-aha-settings";

const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  description: string;
  icon: typeof Monitor;
}> = [
  { value: "light", label: "晴昼", description: "暖白底色，清晰舒适", icon: Sun },
  { value: "dark", label: "静夜", description: "柔和暗色，专注当下", icon: Moon },
  { value: "system", label: "跟随系统", description: "随设备外观自动切换", icon: Monitor },
];

function ThemePreview({ theme }: { theme: ThemePreference }) {
  const palette =
    theme === "dark"
      ? {
          sidebar: "var(--theme-preview-dark-sidebar)",
          ink: "var(--theme-preview-dark-ink)",
          accent: "var(--theme-preview-dark-accent)",
        }
      : {
          sidebar: "var(--theme-preview-light-sidebar)",
          ink: "var(--theme-preview-light-ink)",
          accent: "var(--theme-preview-light-accent)",
        };
  const bg =
    theme === "system"
      ? "linear-gradient(110deg, var(--theme-preview-light-bg) 50%, var(--theme-preview-dark-bg) 50%)"
      : theme === "dark"
        ? "var(--theme-preview-dark-bg)"
        : "var(--theme-preview-light-bg)";
  const line =
    theme === "system"
      ? "linear-gradient(110deg, color-mix(in srgb, var(--theme-preview-light-ink) 16%, transparent) 50%, color-mix(in srgb, var(--theme-preview-dark-ink) 24%, transparent) 50%)"
      : `color-mix(in srgb, ${palette.ink} 16%, transparent)`;
  const sidebarLine = `color-mix(in srgb, ${palette.ink} 18%, transparent)`;

  return (
    <span
      aria-hidden="true"
      className="grid h-[94px] grid-cols-[29%_minmax(0,1fr)] overflow-hidden rounded-[7px] border border-border-subtle"
      style={{ background: bg }}
    >
      <span
        className="flex flex-col gap-1.5 px-[7px] py-3.5"
        style={{ background: palette.sidebar }}
      >
        <span
          className="mb-[9px] h-[5px] w-3/5 rounded-full"
          style={{ background: palette.accent }}
        />
        <span className="h-[3px] rounded-full" style={{ background: sidebarLine }} />
        <span className="h-[3px] w-[72%] rounded-full" style={{ background: sidebarLine }} />
      </span>
      <span className="flex min-w-0 flex-col items-start gap-1.5 px-[11px] pt-[18px] pb-[9px]">
        <span
          className="mb-0.5 h-[5px] w-[43%] rounded-full"
          style={{ background: palette.accent }}
        />
        <span className="h-[3px] w-[90%] rounded-full" style={{ background: line }} />
        <span className="h-[3px] w-[68%] rounded-full" style={{ background: line }} />
        <span
          className="mt-auto flex min-h-[18px] w-full items-center justify-end rounded-[5px] border p-1"
          style={{ borderColor: `color-mix(in srgb, ${palette.ink} 20%, transparent)` }}
        >
          <span className="size-2 rounded-[3px]" style={{ background: palette.accent }} />
        </span>
      </span>
    </span>
  );
}

export function GeneralPage() {
  const themeGroupId = useId();
  const { settings, updateSettings, saveError } = useAhaSettings();
  if (!settings) return null;
  const current = normalizeThemePreference(settings.theme);

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={`${themeGroupId}-hint`}>
        <legend className="text-xs font-semibold text-foreground">工作区主题</legend>
        <p id={`${themeGroupId}-hint`} className="mt-1 text-xs leading-5 text-muted-foreground">
          即点即生效并自动保存；亮暗主题拥有各自独立的对比度令牌。
        </p>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {THEME_OPTIONS.map(({ value, label, description, icon: Icon }) => {
            const selected = current === value;
            return (
              <label
                key={value}
                className={cn(
                  "group relative flex cursor-pointer flex-col rounded-xl border bg-card p-3 transition-colors",
                  selected
                    ? "border-primary ring-1 ring-primary/20"
                    : "border-border-subtle hover:border-primary-border",
                )}
              >
                <input
                  className="peer sr-only"
                  type="radio"
                  name={themeGroupId}
                  value={value}
                  checked={selected}
                  onChange={() => {
                    persistThemePreference(value);
                    updateSettings((prev) => ({ ...prev, theme: value }), "theme");
                  }}
                />
                <span className="pointer-events-none absolute inset-0 rounded-xl peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring" />
                <ThemePreview theme={value} />
                <span className="mt-3 flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>{label}</span>
                  {selected && (
                    <span
                      className="ml-auto flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
                      aria-hidden="true"
                    >
                      <Check className="size-3" strokeWidth={2.5} />
                    </span>
                  )}
                </span>
                <span className="mt-1 text-[11px] leading-4 text-muted-foreground">
                  {description}
                </span>
              </label>
            );
          })}
        </div>
        {saveError?.fieldId === "theme" && (
          <p className="mt-2 text-xs text-destructive" role="alert">
            {saveError.message}
          </p>
        )}
      </fieldset>

      <KernelStatusSection />
    </div>
  );
}

function KernelStatusSection() {
  const [status, setStatus] = useState<KernelProcessStatus | null>(null);
  const [mcpHealth, setMcpHealth] = useState<KernelMcpServerHealth[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadStatus = async () => {
    try {
      setStatus(await invoke<KernelProcessStatus>("kernel_status", { autoStart: false }));
    } catch (err) {
      console.error("获取内核状态失败:", err);
      setActionError(String(err));
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const handleRestart = async () => {
    setBusy(true);
    setActionError(null);
    try {
      setStatus(await invoke<KernelProcessStatus>("kernel_restart"));
    } catch (err) {
      setActionError(`重启内核失败：${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCheckMcp = async () => {
    setBusy(true);
    setActionError(null);
    try {
      setMcpHealth(
        await invoke<KernelMcpServerHealth[]>("kernel_check_mcp_servers", {
          threadId: null,
          projectPath: null,
        }),
      );
    } catch (err) {
      setActionError(`检查 MCP 失败：${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="kernel-status-title"
      className="rounded-xl border border-border-subtle bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 pb-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Cpu className="size-4 text-primary" aria-hidden="true" />
          <h2 id="kernel-status-title" className="m-0 text-xs font-semibold">
            tnbs-agent 内核
          </h2>
        </div>
        {status ? (
          <Badge variant={status.running ? "success" : "neutral"}>
            {status.running ? `运行中 · PID ${status.pid ?? "-"}` : "未启动"}
          </Badge>
        ) : (
          <Badge variant="neutral">检测中…</Badge>
        )}
      </div>

      <div className="space-y-2 px-4 text-xs">
        {status && (
          <dl className="grid grid-cols-1 gap-1.5 text-xs text-muted-foreground sm:grid-cols-2">
            <div>
              <dt className="inline">协议版本：</dt>
              <dd className="inline text-foreground">
                {status.serverInfo?.protocolVersion ?? "v1"}
              </dd>
            </div>
            <div>
              <dt className="inline">内核版本：</dt>
              <dd className="inline text-foreground">{status.serverInfo?.serverVersion ?? "-"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="inline">gRPC：</dt>
              <dd className="inline break-all font-mono text-[11px] text-foreground">
                {status.endpoint || "-"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="inline">内置业务 MCP：</dt>
              <dd className="inline break-all font-mono text-[11px] text-foreground">
                {status.mcpHttpUrl}
              </dd>
            </div>
          </dl>
        )}
        {status?.lastError && (
          <p className="flex items-start gap-1.5 text-xs leading-5 text-destructive" role="alert">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{status.lastError}</span>
          </p>
        )}
        {actionError && (
          <p className="text-xs leading-5 text-destructive" role="alert">
            {actionError}
          </p>
        )}

        {mcpHealth && (
          <ul
            className="space-y-1.5 border-t border-border-subtle pt-3"
            aria-label="业务工具 MCP 连通性"
          >
            {mcpHealth.map((server) => (
              <li key={server.name} className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                {server.healthy ? (
                  <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden="true" />
                ) : (
                  <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                )}
                <code className="font-mono text-[11px] text-foreground">{server.name}</code>
                <Badge variant={server.healthy ? "success" : "danger"}>
                  {server.healthy ? `${server.discoveredToolCount} 个工具` : "连接异常"}
                </Badge>
                {!server.healthy && server.error && (
                  <span className="min-w-0 flex-1 break-words text-[11px] text-muted-foreground">
                    {server.error}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 px-4 pb-4 pt-4">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void handleRestart()}
        >
          <RefreshCw className={busy ? "animate-spin" : ""} aria-hidden="true" />
          重启内核
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void handleCheckMcp()}
        >
          检查 MCP 连通性
        </Button>
      </div>
    </section>
  );
}
