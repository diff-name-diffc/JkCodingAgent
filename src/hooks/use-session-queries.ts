import { useCallback, useEffect, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { confirm } from "@tauri-apps/plugin-dialog";
import type { ChatSession, KernelThreadListPage, KernelThreadSummary, Project } from "../types";
import { useKernelThreadStore } from "../kernel/thread-store";
import { toast } from "../components/Toast";
import { useDebouncedValue } from "./use-debounced-value";

export const CATEGORY_KEY = ["chat", "categories"] as const;
export const sessionKey = (projectId?: string) => ["sessions", projectId ?? null] as const;

function summary(t: KernelThreadSummary): ChatSession {
  return {
    id: t.threadId,
    title: t.title,
    category: t.categoryId,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    isRunning: t.running,
  };
}

/** 游标两侧可能出现同一条刚更新的会话，保留靠前的版本。 */
export function sessionRows(pages: Pick<KernelThreadListPage, "threads">[]): ChatSession[] {
  const rows = new Map<string, ChatSession>();
  for (const { threads } of pages) {
    for (const thread of threads) {
      if (
        thread.kind === "architecture" ||
        thread.categoryId === "arch-design" ||
        rows.has(thread.threadId)
      )
        continue;
      rows.set(thread.threadId, summary(thread));
    }
  }
  return [...rows.values()];
}

function pageRows(data: InfiniteData<KernelThreadListPage>) {
  return sessionRows(data.pages);
}

/** 所有已挂载的项目共享一对宿主监听器。合并列表变化，避免流式事件反复请求同一页。 */
export function useSessionEvents() {
  const client = useQueryClient();
  useEffect(() => {
    const changed = new Set<string | null>();
    let all = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function invalidate() {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (all) void client.invalidateQueries({ queryKey: ["sessions"] });
        else
          for (const id of changed)
            void client.invalidateQueries({ queryKey: sessionKey(id ?? undefined) });
        if (all || changed.has(null)) void client.invalidateQueries({ queryKey: CATEGORY_KEY });
        all = false;
        changed.clear();
      }, 250);
    }
    const events = [
      listen("kernel-threads-changed", () => {
        all = true;
        invalidate();
      }),
      listen<KernelThreadSummary>("kernel-thread-updated", ({ payload }) => {
        if (payload.kind === "architecture") return;
        changed.add(payload.projectId);
        invalidate();
      }),
    ];
    return () => {
      clearTimeout(timer);
      for (const event of events)
        void event
          .then((stop) => stop())
          .catch((error) => console.error("会话事件注销失败", error));
    };
  }, [client]);
}

export function useSessionPages(projectId?: string, categoryId?: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...sessionKey(projectId), "list", categoryId ?? null],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      invoke<KernelThreadListPage>("kernel_list_threads", {
        kind: projectId ? "project" : "chat",
        projectId: projectId ?? null,
        categoryId: categoryId ?? null,
        pageSize: 50,
        pageToken: pageParam || null,
      }),
    getNextPageParam: (page) => page.nextPageToken || undefined,
    select: pageRows,
    enabled,
  });
}

export function useSessionSearch(input: string, projectId?: string) {
  const typed = input.trim();
  const query = useDebouncedValue(typed) === typed ? typed : "";
  return useQuery({
    queryKey: [...sessionKey(projectId), "search", query],
    queryFn: async () => {
      const threads = await invoke<KernelThreadSummary[]>("kernel_search_threads", {
        query,
        kind: projectId ? "project" : "chat",
        projectId: projectId ?? null,
      });
      return sessionRows([{ threads }]);
    },
    enabled: query !== "",
  });
}

export function useSessions(project?: Project, onNavigate?: () => void) {
  const client = useQueryClient();
  const projectId = project?.id;
  const list = useSessionPages(projectId);
  const [selected, setSelected] = useState<ChatSession | null>(null);
  const active = list.data?.find((row) => row.id === selected?.id) ?? selected;

  const select = useCallback(
    (row: ChatSession | null) => {
      setSelected(row);
      onNavigate?.();
    },
    [onNavigate],
  );

  function refresh() {
    void client.invalidateQueries({ queryKey: sessionKey(projectId) });
    if (!project) void client.invalidateQueries({ queryKey: CATEGORY_KEY });
  }

  const {
    mutate: create,
    isPending: creating,
    error: createError,
  } = useMutation({
    mutationFn: (categoryId?: string) =>
      invoke<KernelThreadSummary>("kernel_create_thread", {
        kind: project ? "project" : "chat",
        projectId: projectId ?? null,
        categoryId: categoryId ?? null,
        title: project ? "新会话" : "新对话",
      }),
    onSuccess: (thread) => {
      select(summary(thread));
      refresh();
    },
    onError: (error) => toast.error("创建会话失败：" + String(error)),
  });

  // 只有项目工作区自动恢复最近会话。导航收起或显示文件树不影响会话生命周期。
  const initialized = useRef(false);
  useEffect(() => {
    if (!projectId || initialized.current || !list.data) return;
    initialized.current = true;
    if (selected || creating) return;
    if (list.data.length) setSelected(list.data[0]);
    else create();
  }, [projectId, list.data, selected, creating, create]);

  const { mutate: remove } = useMutation({
    mutationFn: async (id: string) => {
      if (useKernelThreadStore.getState().threads[id]?.running)
        throw new Error("请先停止正在运行的会话。");
      const ok = await confirm("会话的消息和临时文件将一并删除。", {
        title: "删除会话？",
        kind: "warning",
      });
      if (!ok) return false;
      await invoke<void>("kernel_delete_thread", { threadId: id });
      return true;
    },
    onSuccess: (removed, id) => {
      if (!removed) return;
      useKernelThreadStore.getState().removeThread(id);
      setSelected((prev) =>
        prev?.id === id ? (list.data?.find((row) => row.id !== id) ?? null) : prev,
      );
      refresh();
    },
    onError: (error) => toast.error("删除会话失败：" + String(error)),
  });

  const { mutate: move } = useMutation({
    mutationFn: ({ threadId, categoryId }: { threadId: string; categoryId: string }) =>
      invoke<void>("kernel_set_thread_category", { threadId, categoryId }),
    onSuccess: (_, args) => {
      setSelected((prev) =>
        prev?.id === args.threadId ? { ...prev, category: args.categoryId } : prev,
      );
      refresh();
    },
    onError: (error) => toast.error("移动会话失败：" + String(error)),
  });

  return {
    project,
    active,
    select,
    remove,
    move,
    creating,
    createError,
    list,
    sessions: list.data ?? [],
    loading: list.isLoading,
    error: list.error,
    retry: list.refetch,
    start: (categoryId?: string) => {
      if (!project && !categoryId) select(null);
      else if (!creating) create(categoryId);
    },
  };
}

export type SessionController = ReturnType<typeof useSessions>;
