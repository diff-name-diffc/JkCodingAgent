import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type { KernelThreadSummary } from "../types";
import { flattenSessionPages, useProjectSessionsQuery } from "./use-session-queries";

/**
 * 项目会话标题：
 * 1. 与 SessionPanel 的 `useProjectSessionsQuery` 共享 queryKey（React Query 去重）；
 * 2. 监听内核 `kernel-thread-updated` 事件兜底刷新，切换会话时清空事件标题。
 */
export function useProjectSessionTitle(
  projectId: string | null,
  sessionId: string | null,
): string | null {
  const sessionsQuery = useProjectSessionsQuery(projectId ?? "", Boolean(projectId));
  const [eventTitle, setEventTitle] = useState<string | null>(null);

  useEffect(() => {
    setEventTitle(null);
  }, [sessionId]);

  useEffect(() => {
    if (!projectId || !sessionId) return;
    const unlisten = listen<KernelThreadSummary>("kernel-thread-updated", (event) => {
      const payload = event.payload;
      if (payload.kind !== "project" || payload.projectId !== projectId) return;
      if (payload.threadId !== sessionId) return;
      setEventTitle(payload.title?.trim() ? payload.title : null);
    });
    return () => {
      unlisten.then((stopListening) => stopListening()).catch(() => {});
    };
  }, [projectId, sessionId]);

  const cachedSession = flattenSessionPages(sessionsQuery.data).find(
    (session) => session.id === sessionId,
  );
  const cachedTitle = cachedSession?.title?.trim() ? cachedSession.title : null;
  return eventTitle ?? cachedTitle;
}
