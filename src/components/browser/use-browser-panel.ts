import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { confirm } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { BrowserLogEvent, BrowserStatus } from "../../types";
import { normalizeBrowserUrlInput } from "../../lib/browser-url";
import { performBrowserAction, previewPoint, type BrowserAction } from "./actions";
import { useBrowserPreview } from "./useBrowserPreview";

interface Profile {
  profileName: string;
  targetPath: string;
}
const key = (sessionId: string | null) => ["browser", sessionId] as const;

/** 面板按会话挂载，隐藏时停止预览，浏览器进程由宿主保留。 */
export function useBrowserPanel(
  sessionId: string | null,
  active: boolean,
  containerRef: RefObject<HTMLElement | null>,
) {
  const client = useQueryClient();
  const preview = useBrowserPreview({ sessionId, enabled: active, containerRef });
  const [logs, setLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"working" | "stopping" | null>(null);
  const running = useRef(false);
  const query = useQuery({
    queryKey: key(sessionId),
    queryFn: () => invoke<BrowserStatus>("browser_get_status", { sessionId }),
    enabled: active && !!sessionId,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const status = query.data;
  const stopping = pending === "stopping" || status?.state === "stopping";
  function log(message: string) {
    setLogs((prev) => [...prev.slice(-30), message]);
  }

  useEffect(() => {
    if (!sessionId) return;
    const unsubs = [
      listen<BrowserStatus>("browser-status", ({ payload }) => {
        if (payload.sessionId !== sessionId) return;
        void client.cancelQueries({ queryKey: key(sessionId) });
        client.setQueryData(key(sessionId), payload);
        if (payload.message) log(payload.message);
      }),
      listen<BrowserLogEvent>("browser-log", ({ payload }) => {
        if (payload.sessionId === sessionId) log(payload.message);
      }),
    ];
    for (const ready of unsubs) void ready.catch((reason) => setError(String(reason)));
    return () => {
      for (const ready of unsubs) void ready.then((remove) => remove()).catch(console.error);
    };
  }, [client, sessionId]);

  async function run(action: (id: string) => Promise<BrowserStatus | undefined>, stop = false) {
    if (!sessionId || running.current || stopping) return;
    running.current = true;
    setPending(stop ? "stopping" : "working");
    setError(null);
    try {
      const next = await action(sessionId);
      if (next) {
        await client.cancelQueries({ queryKey: key(sessionId) });
        client.setQueryData(key(sessionId), next);
      }
    } catch (reason) {
      setError(String(reason));
      await query.refetch();
    } finally {
      running.current = false;
      setPending(null);
    }
  }

  const start = (id: string) => invoke<BrowserStatus>("browser_start", { sessionId: id });
  const send = (action: BrowserAction) => run((id) => performBrowserAction(id, action));
  return {
    status,
    logs,
    canvasRef: preview.canvasRef,
    error: error ?? preview.error ?? (query.error ? String(query.error) : null),
    busy: pending !== null,
    stopping,
    startBrowser: () => run(start),
    stopBrowser: () =>
      run(async (id) => {
        await invoke<void>("browser_stop", { sessionId: id });
        return { sessionId: id, state: "closed" };
      }, true),
    goBack: () => send({ kind: "back" }),
    reloadPage: () => send({ kind: "reload" }),
    navigateTo: (url: string) => send({ kind: "navigate", url: normalizeBrowserUrlInput(url) }),
    async openCurrentUrl() {
      if (!status?.url || status.url === "about:blank") return;
      try {
        await openUrl(status.url);
      } catch (reason) {
        setError(String(reason));
      }
    },
    importChromeProfile: () =>
      run(async (id) => {
        const ok = await confirm(
          "请先完全退出 Google Chrome。所选个人资料将复制到当前会话并替换已有副本，原始目录保持不变。",
          { title: "导入 Chrome 登录态", kind: "warning" },
        );
        if (!ok) return;
        const profile = await invoke<Profile | null>("browser_import_chrome_profile", {
          sessionId: id,
        });
        if (!profile) return;
        log(`已导入 ${profile.profileName} → ${profile.targetPath}`);
        return start(id);
      }),
    handleCanvasClick(event: MouseEvent<HTMLCanvasElement>) {
      const canvas = event.currentTarget;
      const point = previewPoint(
        canvas,
        canvas.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      if (point) return send({ kind: "click", ...point });
    },
  };
}
