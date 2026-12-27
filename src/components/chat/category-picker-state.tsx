import { useState } from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import type { ChatCategory } from "../../types";
import { cn } from "../../lib/cn";
import { hexWithAlpha } from "../../lib/hex-alpha";
import { resolveCategoryIcon } from "../../lib/category-icon";
import { Button } from "../ui/button";
import { ChatNewCategoryDialog, type ChatCategoryCreateConfig } from "../ChatNewCategoryDialog";
import { ChatWelcomeHeading } from "./chat-welcome-heading";

export interface CategoryPickerStateProps {
  categories: ChatCategory[];
  loading?: boolean;
  onPickCategory: (categoryId: string) => void;
  onCreateCategory?: (name: string, config?: ChatCategoryCreateConfig) => void;
  className?: string;
}

export function CategoryPickerState({
  categories,
  loading = false,
  onPickCategory,
  onCreateCategory,
  className,
}: CategoryPickerStateProps) {
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <div
      className={cn(
        "@container chat-scroll flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 py-4 sm:py-8 short-height:py-2",
        className,
      )}
      aria-busy={loading}
    >
      <div className="my-auto flex w-full max-w-3xl flex-col items-center py-2 sm:py-4 short-height:py-1">
        <ChatWelcomeHeading
          title="选择分类，开始新对话"
          copy="分类决定对话的系统提示词、可用工具集合与共享工程目录。"
        />

        {loading ? (
          <div className="mt-7 grid w-full grid-cols-1 gap-2.5 @lg:grid-cols-2" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, index) => (
              <div
                key={index}
                className="h-18 animate-pulse rounded-xl border border-border-subtle bg-muted"
              />
            ))}
          </div>
        ) : categories.length === 0 ? (
          <div className="mt-7 flex flex-col items-center gap-3 text-xs text-muted-foreground">
            <p>还没有分类。先创建一个分类来组织对话。</p>
            {onCreateCategory && (
              <Button variant="outline" size="sm" onClick={() => setDialogOpen(true)}>
                <Plus aria-hidden="true" />
                新建分类
              </Button>
            )}
          </div>
        ) : (
          <ul
            className="mt-7 grid w-full grid-cols-1 gap-2.5 p-0 @max-3xs:mt-4 @lg:grid-cols-2"
            role="list"
          >
            {categories.map((category) => (
              <li key={category.id} className="min-w-0">
                <CategoryCard category={category} onPick={() => onPickCategory(category.id)} />
              </li>
            ))}
          </ul>
        )}

        {!loading && categories.length > 0 && onCreateCategory && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-4 text-muted-foreground"
            onClick={() => setDialogOpen(true)}
          >
            <Plus aria-hidden="true" />
            新建分类
          </Button>
        )}
      </div>

      {onCreateCategory && (
        <ChatNewCategoryDialog
          open={dialogOpen}
          initialName=""
          title="新建分类"
          confirmLabel="创建"
          showAgentConfig
          onSubmit={(name, config) => {
            onCreateCategory(name, config);
            setDialogOpen(false);
          }}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </div>
  );
}

function CategoryCard({ category, onPick }: { category: ChatCategory; onPick: () => void }) {
  const Icon = resolveCategoryIcon(category.icon);
  const tint = hexWithAlpha(category.color, "1c");
  const iconStyle = tint ? { color: category.color, background: tint } : undefined;

  return (
    <button
      type="button"
      className="group flex min-h-18 w-full items-center gap-3 rounded-xl border border-border-subtle bg-card px-3.5 py-3 text-left transition-colors hover:border-primary-border hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring @max-3xs:min-h-16 @max-3xs:py-2"
      onClick={onPick}
    >
      <span
        className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground-secondary"
        style={iconStyle}
      >
        <Icon className="size-icon-lg" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-foreground">
          {category.name}
        </span>
        <span className="mt-1 block text-2xs text-muted-foreground tabular-nums">
          {category.sessionCount > 0 ? `${category.sessionCount} 个会话` : "还没有会话"}
        </span>
      </span>
      <ArrowUpRight
        className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
        aria-hidden="true"
      />
    </button>
  );
}
