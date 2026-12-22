import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import type {
  AhaSettingsV2,
  ChatCategory,
  ChatSession,
  KernelThreadListPage,
  KernelThreadSummary,
  ModelLibraryEntry,
  SessionSearchResult,
} from "../types";
import { ARCH_DESIGN_CATEGORY } from "../types/architecture";
import { bindPurpose, type PurposeKind } from "../components/settings/providers/provider-registry";
import {
  SESSION_QUERY_KEYS,
  summaryToChatSession,
  useSessionListEventMerge,
} from "./use-session-queries";

export const CHAT_MODELS_QUERY_KEY = ["chat", "models"] as const;

const QUERY_KEYS = {
  sessions: (category?: string) =>
    category === undefined
      ? SESSION_QUERY_KEYS.chatList
      : (["chat", "sessions", category] as const),
  categories: ["chat", "categories"] as const,
  models: CHAT_MODELS_QUERY_KEY,
} as const;

export function useChatSessionUpdates(enabled = true) {
  useSessionListEventMerge({ kind: "chat" }, enabled);
}

export function useChatSessionsQuery(category?: string, enabled = true) {
  return useQuery({
    queryKey: QUERY_KEYS.sessions(category),
    queryFn: async (): Promise<ChatSession[]> => {
      const page = await invoke<KernelThreadListPage>("kernel_list_threads", {
        kind: "chat",
        categoryId: category ?? null,
        projectId: null,
        projectPath: null,
        archived: false,
        pageSize: 200,
        pageToken: null,
      });
      return page.threads
        .filter((t) => t.categoryId !== ARCH_DESIGN_CATEGORY)
        .map(summaryToChatSession);
    },
    enabled,
  });
}

export function useCreateChatSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { title: string; category?: string }) => {
      const created = await invoke<KernelThreadSummary>("kernel_create_thread", {
        kind: "chat",
        categoryId: args.category ?? "tech",
        projectId: null,
        projectPath: null,
        title: args.title,
      });
      return summaryToChatSession(created);
    },
    onSuccess: (createdSession) => {
      qc.setQueryData<ChatSession[]>(QUERY_KEYS.sessions(), (sessions = []) => [
        createdSession,
        ...sessions.filter((session) => session.id !== createdSession.id),
      ]);
      void qc.invalidateQueries({ queryKey: ["chat", "sessions"] });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.categories });
    },
  });
}

export function useDeleteChatSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      invoke<void>("kernel_delete_thread", { threadId: sessionId }),
    onSuccess: (_data, sessionId) => {
      qc.setQueryData<ChatSession[]>(QUERY_KEYS.sessions(), (sessions) =>
        sessions?.filter((session) => session.id !== sessionId),
      );
      qc.setQueriesData<SessionSearchResult[]>({ queryKey: ["sessions", "search"] }, (results) =>
        results?.filter((result) => result.sessionId !== sessionId),
      );
      void qc.invalidateQueries({ queryKey: ["chat", "sessions"] });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.categories });
    },
  });
}

// ── Categories ────────────────────────────────────────────────────────────

export function useChatCategoriesQuery(enabled = true) {
  return useQuery({
    queryKey: QUERY_KEYS.categories,
    queryFn: () => invoke<ChatCategory[]>("chat_list_categories"),
    enabled,
  });
}

export function useCreateChatCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      name: string;
      icon?: string;
      color?: string;
      allowedTools?: string[];
      systemPrompt?: string;
    }) =>
      invoke<ChatCategory>("chat_create_category", {
        name: args.name,
        icon: args.icon ?? "Folder",
        color: args.color ?? "#297c70",
        allowedTools: args.allowedTools ?? null,
        systemPrompt: args.systemPrompt ?? null,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.categories });
    },
  });
}

export function useUpdateChatCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { categoryId: string; name?: string; icon?: string; color?: string }) =>
      invoke<ChatCategory | null>("chat_update_category", {
        categoryId: args.categoryId,
        name: args.name ?? null,
        icon: args.icon ?? null,
        color: args.color ?? null,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.categories });
      void qc.invalidateQueries({ queryKey: ["chat", "sessions"] });
    },
  });
}

export function useDeleteChatCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (categoryId: string) => invoke<void>("chat_delete_category", { categoryId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.categories });
      void qc.invalidateQueries({ queryKey: ["chat", "sessions"] });
    },
  });
}

export function useSetChatSessionCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { workspaceId: string; categoryId: string }) =>
      invoke<void>("kernel_set_thread_category", {
        threadId: args.workspaceId,
        categoryId: args.categoryId,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.categories });
      void qc.invalidateQueries({ queryKey: ["chat", "sessions"] });
    },
  });
}

// ── Models ────────────────────────────────────────────────────────────────

export function useChatModelsQuery() {
  return useQuery({
    queryKey: QUERY_KEYS.models,
    queryFn: () => invoke<AhaSettingsV2>("aha_get_settings_v2"),
  });
}

export function useBindChatModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, entry }: { kind: PurposeKind; entry: ModelLibraryEntry }) => {
      const current = await invoke<AhaSettingsV2>("aha_get_settings_v2");
      const next = bindPurpose(current, kind, entry);
      return invoke<AhaSettingsV2>("aha_save_settings_v2", { settings: next });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: CHAT_MODELS_QUERY_KEY });
    },
  });
}
