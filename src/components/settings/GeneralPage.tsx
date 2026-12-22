import { useEffect, useId, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, Cpu, Monitor, Moon, RefreshCw, Sun } from "lucide-react";
import type { KernelMcpServerHealth, KernelProcessStatus } from "../../types";
import {
  normalizeThemePreference,
  persistThemePreference,
  type ThemePreference,
} from "../../lib/theme";
import { Button } from "../ui/button";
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
  return (
    <span className="ai-theme-preview" data-theme={theme} aria-hidden="true">
      <span className="ai-theme-preview-sidebar">
        <span />
        <span />
        <span />
      </span>
      <span className="ai-theme-preview-main">
        <span className="ai-theme-preview-title" />
        <span className="ai-theme-preview-line" />
        <span className="ai-theme-preview-line" />
        <span className="ai-theme-preview-composer">
          <span />
        </span>
      </span>
    </span>
  );
}

/**
 * 「通用」页：外观主题。即点即生效——先落 DOM/本地缓存（立即预览），
 * 再经 use-aha-settings 自动保存管线写入 `AhaSettingsV2.theme`。
 */
export function GeneralPage() {
  const themeGroupId = useId();
  const { settings, updateSettings, saveError } = useAhaSettings();
  if (!settings) return null;
  const current = normalizeThemePreference(settings.theme);

  return (
    <div className="ai-set-page">
      <fieldset className="ai-theme-fieldset" aria-describedby={`${themeGroupId}-hint`}>
        <legend className="ai-set-field-label">工作区主题</legend>
        <p className="ai-theme-intro">让工作区适合此刻的光线，也适合你的节奏。</p>
        <div className="ai-theme-options">
          {THEME_OPTIONS.map(({ value, label, description, icon: Icon }) => (
            <label key={value} className="ai-theme-choice">
              <input
                className="sr-only"
                type="radio"
                name={themeGroupId}
                value={value}
                checked={current === value}
                onChange={() => {
                  persistThemePreference(value);
                  updateSettings((prev) => ({ ...prev, theme: value }), "theme");
                }}
              />
              <span className="ai-theme-card">
                <ThemePreview theme={value} />
                <span className="ai-theme-card-heading">
                  <Icon size={15} aria-hidden="true" />
                  <span>{label}</span>
                  <span className="ai-theme-check" aria-hidden="true">
                    <Check size={11} strokeWidth={2.5} />
                  </span>
                </span>
                <span className="ai-theme-card-description">{description}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="ai-settings-hint" id={`${themeGroupId}-hint`}>
          选择后即刻生效，偏好会自动保存。
        </p>
        {saveError?.fieldId === "theme" && (
          <span className="ai-set-field-error">{saveError.message}</span>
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

  const loadStatus = async () => {
    try {
      const next = await invoke<KernelProcessStatus>("kernel_status", { autoStart: false });
      setStatus(next);
    } catch (err) {
      console.error("获取内核状态失败:", err);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const handleRestart = async () => {
    setBusy(true);
    try {
      const next = await invoke<KernelProcessStatus>("kernel_restart");
      setStatus(next);
    } finally {
      setBusy(false);
    }
  };

  const handleCheckMcp = async () => {
    setBusy(true);
    try {
      const servers = await invoke<KernelMcpServerHealth[]>("kernel_check_mcp_servers", {
        threadId: null,
        projectPath: null,
      });
      setMcpHealth(servers);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-6 space-y-2 rounded-lg border border-border/60 bg-muted/20 p-4">
      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
        <Cpu size={15} aria-hidden="true" />
        <span>tnbs-agent 内核</span>
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          {status ? (status.running ? `运行中 · PID ${status.pid ?? "-"}` : "未启动") : "检测中…"}
        </span>
      </div>
      {status && (
        <div className="space-y-1 text-xs text-muted-foreground">
          <div>
            协议：{status.serverInfo?.protocolVersion ?? "v2"} · 版本：
            {status.serverInfo?.serverVersion ?? "-"}
          </div>
          <div className="truncate font-mono">gRPC：{status.endpoint || "-"}</div>
          <div className="truncate font-mono">内置 MCP：{status.mcpHttpUrl}</div>
          {status.lastError && <div className="text-destructive">错误：{status.lastError}</div>}
        </div>
      )}
      {mcpHealth && (
        <div className="space-y-1 pt-1 text-xs">
          {mcpHealth.map((s) => (
            <div key={s.name} className="flex items-center gap-2">
              <span className={s.healthy ? "text-emerald-600" : "text-destructive"}>
                {s.healthy ? "●" : "○"}
              </span>
              <code className="font-mono">{s.name}</code>
              <span className="text-muted-foreground">
                {s.healthy ? `${s.discoveredToolCount} 工具` : s.error}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2 pt-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void handleRestart()}
        >
          <RefreshCw className={`mr-1 h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden />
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
