import { QueryClient } from "@tanstack/react-query";

/**
 * 应用共享的 TanStack Query client：缓存会话列表、线程元数据与分类/模型配置。
 * 流式回合事件不经 Query，走内核 thread-store 的 Tauri Channel 增量更新。
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // 数据来自本机后端；窗口聚焦自动重拉只会产生多余 gRPC/SQLite 调用。
      refetchOnWindowFocus: false,
      staleTime: 30_000,
      retry: 1,
    },
    mutations: {
      retry: 0,
    },
  },
});
