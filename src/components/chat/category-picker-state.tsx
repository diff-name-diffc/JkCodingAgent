import { memo, useState } from "react";
import {
  ArrowUpRight,
  FolderPlus,
  MessagesSquare,
  MoreHorizontal,
  Pencil,
  Trash2,
  Wrench,
} from "lucide-react";
import type { ChatCategory } from "../../types";
import { useUIStore } from "../../stores/ui-store";
import { useChatCategoriesQuery, useEditCategory } from "../../hooks/use-chat-queries";
import { useToolCatalog } from "../../hooks/use-tool-catalog";
import { resolveCategoryIcon } from "../../lib/category-icon";
import { hexWithAlpha } from "../../lib/hex-alpha";
import { isMcpToolName } from "../../lib/mcp-category-tools";
import { useAhaSettings } from "../settings/use-aha-settings";
import { businessSelection } from "../settings/tools/tool-selection";
import { ConfirmDialog } from "../settings/ConfirmDialog";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/empty-state";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../ui/dropdown-menu";
import { ChatNewCategoryDialog } from "../ChatNewCategoryDialog";

type Edit = { kind: "create" } | { kind: "rename" | "delete"; category: ChatCategory };

export function CategoryPickerState({
  onPick,
  creating,
}: {
  onPick: (id: string) => void;
  creating: boolean;
}) {
  const categories = useChatCategoriesQuery();
  const { chatCategoryConfigs } = useAhaSettings();
  const catalog = useToolCatalog();
  const [editing, setEditing] = useState<Edit | null>(null);
  const edit = useEditCategory();
  const done = () => setEditing(null);
  const items = categories.data ?? [];
  const category = editing && "category" in editing ? editing.category : undefined;

  return (
    <div
      className="@container chat-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-6 sm:px-8 short-height:py-4"
      aria-busy={categories.isLoading || creating}
    >
      <div className="mx-auto my-auto w-full max-w-chat-column space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 grow basis-48">
            <h1 className="text-2xl font-semibold tracking-tight">开始新对话</h1>
            <p className="mt-2 text-sm leading-5 text-muted-foreground">
              选择分类，使用对应的工具和提示词。
            </p>
          </div>
          <Button
            variant="outline"
            className="h-control-lg"
            onClick={() => setEditing({ kind: "create" })}
          >
            <FolderPlus aria-hidden />
            新建分类
          </Button>
        </header>
        {categories.isLoading ? (
          <p role="status" className="text-sm text-muted-foreground">
            正在读取分类…
          </p>
        ) : categories.error ? (
          <EmptyState
            title="无法读取分类"
            description={String(categories.error)}
            action={
              <Button variant="outline" onClick={() => void categories.refetch()}>
                重试
              </Button>
            }
          />
        ) : !items.length ? (
          <EmptyState
            title="还没有聊天分类"
            description="新建一个分类即可开始对话。"
            icon={<MessagesSquare />}
          />
        ) : (
          <ul aria-label="对话分类" className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
            {items.map((category) => {
              const allowed = chatCategoryConfigs.find(
                (item) => item.categoryId === category.id,
              )?.allowedTools;
              const count =
                catalog.data && allowed
                  ? businessSelection(catalog.data, allowed).active.size +
                    allowed.filter(isMcpToolName).length
                  : undefined;
              return (
                <CategoryCard
                  key={category.id}
                  category={category}
                  count={count}
                  disabled={creating}
                  onPick={onPick}
                  onEdit={setEditing}
                />
              );
            })}
          </ul>
        )}
        {catalog.error && (
          <p role="alert" className="text-xs text-destructive">
            无法读取工具目录，{String(catalog.error)}
          </p>
        )}
      </div>
      <ChatNewCategoryDialog
        open={!!editing && editing.kind !== "delete"}
        initialName={category?.name ?? ""}
        showAgentConfig={!category}
        title={category ? "重命名分类" : "新建分类"}
        confirmLabel={category ? "保存" : "创建"}
        busy={edit.isPending}
        onClose={done}
        onSubmit={(name, config) => {
          edit.mutate(
            category
              ? { kind: "rename", categoryId: category.id, name }
              : { kind: "create", name, ...config },
            { onSuccess: done },
          );
        }}
      />
      {editing?.kind === "delete" && (
        <ConfirmDialog
          open
          title={`删除「${editing.category.name}」？`}
          description="已有会话将移到未分类。该分类的工具选择和提示词将被删除。"
          onCancel={done}
          onConfirm={() =>
            edit.mutate({ kind: "delete", categoryId: editing.category.id }, { onSuccess: done })
          }
        />
      )}
    </div>
  );
}

const CategoryCard = memo(function CategoryCard({
  category,
  count,
  onPick,
  onEdit,
  disabled,
}: {
  category: ChatCategory;
  count?: number;
  disabled: boolean;
  onPick: (id: string) => void;
  onEdit: (edit: Edit) => void;
}) {
  const Icon = resolveCategoryIcon(category.icon);
  const tint = hexWithAlpha(category.color, "19");
  const { setActiveChatCategoryId } = useAhaSettings();
  return (
    <li className="group relative min-w-0 rounded-xl border border-border-subtle bg-card motion-safe:transition-colors hover:border-primary-border focus-within:border-primary">
      <button
        type="button"
        disabled={disabled}
        onClick={() => onPick(category.id)}
        className="flex w-full min-w-0 items-center gap-3 rounded-xl py-5 pe-12 ps-4 text-left focus-visible:outline-2 focus-visible:outline-ring @sm:gap-4 @sm:py-6 @sm:ps-5"
        aria-label={`在「${category.name}」中新建会话`}
      >
        <span
          style={tint ? { backgroundColor: tint, color: category.color } : undefined}
          className="flex size-control-touch shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary"
        >
          <Icon className="size-icon-lg" strokeWidth={1.8} aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-2 text-base font-semibold group-hover:text-primary">
            <span className="truncate">{category.name}</span>
            <ArrowUpRight className="size-icon-sm shrink-0 text-primary" aria-hidden />
          </span>
          <span className="mt-1 block truncate text-xs leading-5 text-muted-foreground">
            {category.sessionCount} 个会话{count !== undefined && ` · ${count} 个工具`}
          </span>
        </span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground"
            aria-label={"管理分类 " + category.name}
          >
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              setActiveChatCategoryId(category.id);
              useUIStore.getState().openAppSettings({ tab: "tools" });
            }}
          >
            <Wrench aria-hidden />
            工具与提示词
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onEdit({ kind: "rename", category })}>
            <Pencil aria-hidden />
            重命名
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => onEdit({ kind: "delete", category })}
          >
            <Trash2 aria-hidden />
            删除分类
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
});
