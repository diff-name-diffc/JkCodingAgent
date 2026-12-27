import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import type { ChatCategory } from "../types";
import { refreshCachedChatCategories } from "../components/settings/use-aha-settings";
import { toast } from "../components/Toast";
import { CATEGORY_KEY, sessionKey } from "./use-session-queries";

export function useChatCategoriesQuery(enabled = true) {
  return useQuery({
    queryKey: CATEGORY_KEY,
    queryFn: () => invoke<ChatCategory[]>("chat_list_categories"),
    enabled,
  });
}

type CategoryEdit =
  | { kind: "create"; name: string; systemPrompt?: string; allowedTools?: string[] }
  | { kind: "rename"; categoryId: string; name: string }
  | { kind: "delete"; categoryId: string };

export function useEditCategory() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (edit: CategoryEdit) => {
      switch (edit.kind) {
        case "create":
          await invoke<ChatCategory>("chat_create_category", {
            name: edit.name,
            icon: "Folder",
            color: null,
            allowedTools: edit.allowedTools ?? null,
            systemPrompt: edit.systemPrompt ?? null,
          });
          break;
        case "rename": {
          const updated = await invoke<ChatCategory | null>("chat_update_category", {
            categoryId: edit.categoryId,
            name: edit.name,
            icon: null,
            color: null,
          });
          if (!updated) throw new Error("分类不存在或已删除");
          break;
        }
        case "delete":
          await invoke<void>("chat_delete_category", { categoryId: edit.categoryId });
      }
    },
    onSuccess: async (_, edit) => {
      void client.invalidateQueries({ queryKey: CATEGORY_KEY });
      if (edit.kind === "delete") void client.invalidateQueries({ queryKey: sessionKey() });
      await refreshCachedChatCategories(edit.kind === "delete" ? edit.categoryId : undefined);
    },
    onError: (error) => toast.error("更新分类失败：" + String(error)),
  });
}
