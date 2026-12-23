import { useId } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import type { ChatCategoryAgentConfig } from "../../../types";
import { ToolsTab } from "./ToolsTab";
import { DEFAULT_CHAT_CATEGORY_SYSTEM_PROMPT } from "../use-aha-settings";
import { Textarea } from "../../ui/textarea";
import { Button } from "../../ui/button";
import { cn } from "../../../lib/cn";

type CategoryConfigPatch =
  | Partial<ChatCategoryAgentConfig>
  | ((config: ChatCategoryAgentConfig) => Partial<ChatCategoryAgentConfig>);

export function ChatCategoryToolsTab({
  configs,
  activeCategoryId,
  onActiveCategoryChange,
  onReload,
  onChange,
}: {
  configs: ChatCategoryAgentConfig[];
  activeCategoryId: string | null;
  onActiveCategoryChange: (categoryId: string) => void;
  onReload: () => void;
  onChange: (categoryId: string, patch: CategoryConfigPatch) => void;
}) {
  const promptId = useId();
  const activeConfig =
    configs.find((config) => config.categoryId === activeCategoryId) ?? configs[0] ?? null;

  if (!activeConfig) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border px-4 py-6 text-xs text-muted-foreground">
        <span>暂无聊天分类；创建分类后会自动生成默认工具与提示词配置。</span>
        <Button type="button" variant="outline" size="sm" onClick={onReload}>
          <RefreshCw aria-hidden="true" />
          刷新分类
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="m-0 text-xs font-semibold text-foreground">选择分类</h4>
          <Button type="button" variant="ghost" size="sm" onClick={onReload}>
            <RefreshCw aria-hidden="true" />
            刷新分类
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="聊天分类">
          {configs.map((config) => {
            const selected = config.categoryId === activeConfig.categoryId;
            return (
              <button
                key={config.categoryId}
                type="button"
                aria-pressed={selected}
                className={cn(
                  "min-h-8 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  selected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border-subtle bg-card text-foreground-secondary hover:bg-muted hover:text-foreground",
                )}
                onClick={() => onActiveCategoryChange(config.categoryId)}
              >
                {config.categoryName}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2.5 rounded-xl border border-border-subtle bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={promptId} className="text-xs font-semibold text-foreground">
            {activeConfig.categoryName} · 系统提示词
          </label>
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {activeConfig.systemPrompt.length} 字
          </span>
        </div>
        <p className="text-[11px] leading-5 text-muted-foreground">
          仅影响当前分类下的普通聊天会话；运行时追加分类名称、ID
          与系统时间，目录边界由程序固定注入。
        </p>
        <Textarea
          id={promptId}
          className="min-h-52 resize-y text-xs leading-6"
          value={activeConfig.systemPrompt}
          onChange={(event) =>
            onChange(activeConfig.categoryId, { systemPrompt: event.target.value })
          }
          spellCheck={false}
        />
        <div className="flex items-center justify-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              onChange(activeConfig.categoryId, {
                systemPrompt: DEFAULT_CHAT_CATEGORY_SYSTEM_PROMPT,
              })
            }
          >
            <RotateCcw aria-hidden="true" />
            恢复默认提示词
          </Button>
        </div>
      </div>

      <ToolsTab
        title="可用工具"
        context="chat"
        allowedTools={activeConfig.allowedTools}
        onChange={(next) => onChange(activeConfig.categoryId, { allowedTools: next })}
      />
    </div>
  );
}
