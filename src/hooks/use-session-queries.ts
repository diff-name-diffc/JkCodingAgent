import { useEffect } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  ChatSession,
  KernelThreadListPage,
  KernelThreadSummary,
  ProjectSession,
  SessionPage,
  SessionSearchResult,
} from "../types";
import { ARCH_DESIGN_CATEGORY } from "../types/architecture";

export type SessionListScope = { kind: "chat" } | { kind: "project"; projectId: string };

export const SESSION_QUERY_KEYS = {
  chatList: ["chat", "sessions", "all"] as const,
  projectList: (projectId: string) => ["project", "sessions", projectId] as const,
  sessionSearch: (query: string, kind: string, projectId?: string | null) =>
    ["sessions", "search", kind, projectId ?? "all", query] as const,
} as const;

export type SessionPages<T> = InfiniteData<SessionPage<T>>;

export function summaryToChatSession(t: KernelThreadSummary): ChatSession {
  return {
    id: t.threadId,
    title: t.title,
    category: t.categoryId,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    isRunning: t.running,
  };
}

export function summaryToProjectSession(t: KernelThreadSummary): ProjectSession {
  return {
    id: t.threadId,
    projectId: t.projectId ?? "",
    title: t.title,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    isRunning: t.running,
  };
}

export function flattenSessionPages<T extends { id: string }>(
  data: SessionPages<T> | undefined,
): T[] {
  if (!data) return [];
  const seen = new Set<string>();
  const items: T[] = [];
  for (const page of data.pages) {
    for (const item of page.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
  }
  return items;
}

const INVALIDATE_DEBOUNCE_MS = 250;

export function useSessionListEventMerge(scope: SessionListScope, enabled = true) {
  const qc = useQueryClient();
  const scopeKind = scope.kind;
  const scopeProjectId = scope.kind === "project" ? scope.projectId : null;

  useEffect(() => {
    if (!enabled) return;
    if (scopeKind === "project" && !scopeProjectId) return;

    const listPrefix: readonly unknown[] =
      scopeKind === "chat" ? ["chat", "sessions"] : ["project", "sessions", scopeProjectId];

    let invalidateTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleInvalidate = () => {
      if (invalidateTimer !== null) return;
      invalidateTimer = setTimeout(() => {
        invalidateTimer = null;
        void qc.invalidateQueries({ queryKey: listPrefix });
        void qc.invalidateQueries({ queryKey: ["sessions", "search"] });
      }, INVALIDATE_DEBOUNCE_MS);
    };

    const unlistenChanged = listen("kernel-threads-changed", () => {
      scheduleInvalidate();
    });
    const unlistenUpdated = listen<KernelThreadSummary>("kernel-thread-updated", (event) => {
      const t = event.payload;
      if (scopeKind === "chat") {
        if (t.kind !== "chat" || t.categoryId === ARCH_DESIGN_CATEGORY) return;
      } else if (t.kind !== "project" || t.projectId !== scopeProjectId) {
        return;
      }
      scheduleInvalidate();
    });

    return () => {
      if (invalidateTimer !== null) clearTimeout(invalidateTimer);
      unlistenChanged.then((stop) => stop()).catch(() => {});
      unlistenUpdated.then((stop) => stop()).catch(() => {});
    };
  }, [enabled, qc, scopeKind, scopeProjectId]);
}

export function useSessionSearchQuery({
  query,
  kind,
  projectId = null,
  enabled = true,
}: {
  query: string;
  kind: "chat" | "project";
  projectId?: string | null;
  limit?: number;
  enabled?: boolean;
}) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: SESSION_QUERY_KEYS.sessionSearch(trimmed, kind, projectId),
    queryFn: async (): Promise<SessionSearchResult[]> => {
      const items = await invoke<KernelThreadSummary[]>("kernel_search_threads", {
        query: trimmed,
        kind,
        projectId,
        projectPath: null,
      });
      return items.map((t) => ({
        sessionId: t.threadId,
        sessionTitle: t.title,
        sessionKind: t.kind === "project" ? "project" : "chat",
        category: t.categoryId,
        updatedAt: t.updatedAt,
      }));
    },
    placeholderData: keepPreviousData,
    enabled: enabled && trimmed.length > 0,
  });
}

export function useProjectSessionsQuery(projectId: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: SESSION_QUERY_KEYS.projectList(projectId),
    queryFn: async ({ pageParam }): Promise<SessionPage<ProjectSession>> => {
      const page = await invoke<KernelThreadListPage>("kernel_list_threads", {
        kind: "project",
        categoryId: null,
        projectId,
        projectPath: null,
        archived: false,
        pageSize: 50,
        pageToken: pageParam || null,
      });
      const items = page.threads.map(summaryToProjectSession);
      return {
        items,
        total: items.length,
        hasMore: Boolean(page.nextPageToken),
        nextCursor: page.nextPageToken || null,
      };
    },
    initialPageParam: "" as string,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore && lastPage.nextCursor ? lastPage.nextCursor : undefined,
    enabled,
  });
}

export function useCreateProjectSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { projectId: string; projectPath?: string; title?: string }) => {
      const created = await invoke<KernelThreadSummary>("kernel_create_thread", {
        kind: "project",
        categoryId: null,
        projectId: args.projectId,
        projectPath: args.projectPath ?? null,
        title: args.title ?? "新会话",
      });
      return summaryToProjectSession(created);
    },
    onSuccess: (_session, args) => {
      void qc.invalidateQueries({ queryKey: ["project", "sessions", args.projectId] });
    },
  });
}

export function useDeleteProjectSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { sessionId: string; projectId: string }) =>
      invoke<void>("kernel_delete_thread", { threadId: args.sessionId }),
    onSuccess: (_data, args) => {
      qc.setQueriesData<SessionSearchResult[]>({ queryKey: ["sessions", "search"] }, (results) =>
        results?.filter((result) => result.sessionId !== args.sessionId),
      );
      void qc.invalidateQueries({ queryKey: ["project", "sessions", args.projectId] });
    },
  });
}
