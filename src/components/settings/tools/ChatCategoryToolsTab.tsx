import { useId } from "react";
import { ChevronRight, FileText, RefreshCw, RotateCcw } from "lucide-react";
import type { ChatCategoryAgentConfig } from "../../../types";
import { ToolsTab } from "./ToolsTab";
import { DEFAULT_CHAT_CATEGORY_SYSTEM_PROMPT } from "../use-aha-settings";
import { Section } from "../Section";
import { FieldLabel } from "../FieldLabel";
import { Textarea } from "../../ui/textarea";
import { Button } from "../../ui/button";
import { EmptyState } from "../../ui/empty-state";
import { cn } from "../../../lib/cn";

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
  onChange: (categoryId: string, patch: Partial<ChatCategoryAgentConfig>) => void;
}) {
  const promptId = useId();
  const active = configs.find((config) => config.categoryId === activeCategoryId) ?? configs[0];
  const refresh = (
    <Button variant="ghost" size="sm" onClick={onReload}>
      <RefreshCw aria-hidden />
      刷新分类
    </Button>
  );
  if (!active)
    return (
      <EmptyState
        title="暂无聊天分类"
        description="创建分类后即可配置工具与提示词。"
        action={refresh}
      />
    );

  return (
    <div className="space-y-5">
      <Section title="聊天分类" aside={<div className="ms-auto">{refresh}</div>}>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="聊天分类">
          {configs.map((config) => {
            const selected = config.categoryId === active.categoryId;
            return (
              <Button
                key={config.categoryId}
                variant="outline"
                aria-pressed={selected}
                className={cn(
                  "max-w-full rounded-full text-xs",
                  selected &&
                    "border-primary-border bg-primary-soft text-primary hover:bg-primary-soft",
                )}
                onClick={() => onActiveCategoryChange(config.categoryId)}
              >
                <span className="truncate" title={config.categoryName}>
                  {config.categoryName}
                </span>
              </Button>
            );
          })}
        </div>
        <details
          key={active.categoryId}
          className="group rounded-lg border border-border-subtle bg-card"
        >
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-xs hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <FileText className="size-icon-md shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 truncate font-medium">{active.categoryName} · 系统提示词</span>
            <span className="ms-auto shrink-0 tabular-nums text-muted-foreground">
              {active.systemPrompt.length} 字
            </span>
            <ChevronRight
              className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
              aria-hidden
            />
          </summary>
          <div className="space-y-2 border-t border-border-subtle p-3">
            <label htmlFor={promptId} className="block">
              <FieldLabel label="仅用于当前分类，发送时附加会话目录。" />
            </label>
            <Textarea
              id={promptId}
              className="min-h-44 resize-y text-xs leading-6"
              value={active.systemPrompt}
              onChange={(event) =>
                onChange(active.categoryId, { systemPrompt: event.target.value })
              }
              spellCheck={false}
            />
            <div className="flex justify-end">
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  onChange(active.categoryId, { systemPrompt: DEFAULT_CHAT_CATEGORY_SYSTEM_PROMPT })
                }
              >
                <RotateCcw aria-hidden />
                使用通用提示词
              </Button>
            </div>
          </div>
        </details>
      </Section>
      <ToolsTab
        context="chat"
        allowedTools={active.allowedTools}
        onChange={(allowedTools) => onChange(active.categoryId, { allowedTools })}
      />
    </div>
  );
}
