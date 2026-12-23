import { useEffect, useId, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw, Search } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { toast } from "../../Toast";
import { FieldLabel } from "../FieldLabel";
import { Input } from "../../ui/input";
import { Button } from "../../ui/button";
import { cn } from "../../../lib/cn";
import { isImeComposing } from "../../../lib/keyboard-bindings";
import { moveListFocus } from "../../../lib/list-focus";

/**
 * 模型名称输入 + 「获取模型」可搜索候选下拉（Popover 非模态锚定输入框）。
 * 草稿本地编辑、失焦提交；选中候选立即提交。
 */
export function ModelNameField({
  committedValue,
  fetchable,
  apiBase,
  apiKey,
  onCommit,
}: {
  committedValue: string;
  fetchable: boolean;
  apiBase: string;
  apiKey: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(committedValue);
  const [fetchedModels, setFetchedModels] = useState<string[] | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const modelInputRef = useRef<HTMLInputElement>(null);
  const modelSearchRef = useRef<HTMLInputElement>(null);
  const modelListRef = useRef<HTMLDivElement>(null);
  const modelListId = useId();

  useEffect(() => setDraft(committedValue), [committedValue]);

  const filteredModels = useMemo(() => {
    if (!fetchedModels) return [];
    const q = modelQuery.trim().toLowerCase();
    return q ? fetchedModels.filter((m) => m.toLowerCase().includes(q)) : fetchedModels;
  }, [fetchedModels, modelQuery]);

  async function toggleFetchModels() {
    if (fetchedModels) {
      setFetchedModels(null);
      return;
    }
    setFetchingModels(true);
    try {
      const list = await invoke<string[]>("dispatcher_fetch_models", {
        apiBase,
        apiKey,
      });
      if (list.length === 0) {
        toast.error("服务商未返回任何模型");
      } else {
        setModelQuery("");
        setFetchedModels(list);
      }
    } catch (error) {
      toast.error(`获取模型失败：${String(error)}`);
    } finally {
      setFetchingModels(false);
    }
  }

  function pickModel(value: string) {
    setFetchedModels(null);
    setDraft(value);
    onCommit(value);
  }

  const trimmedDraft = draft.trim();

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel label="模型名称" tip="服务商接口中的模型标识，如 gpt-4o、deepseek-chat。" />
        {fetchable && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void toggleFetchModels()}
            disabled={fetchingModels || !apiBase || !apiKey}
            title={!apiBase || !apiKey ? "先填写 URL 和 API Key" : undefined}
          >
            <RefreshCw
              className={cn(
                "size-3.5",
                fetchingModels && "animate-spin motion-reduce:animate-none",
              )}
              aria-hidden="true"
            />
            {fetchedModels ? "收起列表" : "获取模型"}
          </Button>
        )}
      </div>

      <Popover.Root
        open={Boolean(fetchedModels)}
        modal={false}
        onOpenChange={(open) => {
          if (!open) setFetchedModels(null);
        }}
      >
        <Popover.Anchor asChild>
          <Input
            ref={modelInputRef}
            aria-label="模型名称"
            className="font-mono text-xs"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (trimmedDraft !== committedValue) onCommit(trimmedDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" && fetchedModels) {
                e.preventDefault();
                setFetchedModels(null);
              }
            }}
            placeholder="模型名称，如 gpt-4o"
            spellCheck={false}
          />
        </Popover.Anchor>

        {fetchedModels && (
          <Popover.Portal>
            <Popover.Content
              aria-label="从已获取列表选择模型"
              className="z-[400] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-md animate-fade-in"
              align="start"
              sideOffset={6}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                modelSearchRef.current?.focus();
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                modelInputRef.current?.focus();
              }}
            >
              <div className="relative flex items-center border-b border-border-subtle px-3 focus-within:border-primary">
                <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <input
                  ref={modelSearchRef}
                  aria-label="搜索模型名称"
                  className="h-9 min-w-0 flex-1 bg-transparent px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground"
                  value={modelQuery}
                  onChange={(e) => setModelQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      if (
                        moveListFocus(modelListRef.current, "ArrowDown", {
                          selector: "[data-model-option]",
                        })
                      ) {
                        e.preventDefault();
                      }
                      return;
                    }
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (isImeComposing(e) || filteredModels.length === 0) return;
                      pickModel(filteredModels[0]);
                    }
                  }}
                  placeholder="搜索模型名称…"
                  spellCheck={false}
                />
              </div>
              <div
                ref={modelListRef}
                id={modelListId}
                role="group"
                aria-label="候选模型"
                className="chat-scroll max-h-56 overflow-y-auto p-1.5"
                onKeyDown={(e) => {
                  if (isImeComposing(e)) return;
                  if (
                    ["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key) &&
                    moveListFocus(modelListRef.current, e.key, {
                      selector: "[data-model-option]",
                      wrap: false,
                    })
                  ) {
                    e.preventDefault();
                  }
                }}
              >
                {filteredModels.length === 0 ? (
                  <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                    没有匹配的模型
                  </div>
                ) : (
                  filteredModels.map((item) => {
                    const selected = item === committedValue.trim();
                    return (
                      <button
                        key={item}
                        data-model-option="true"
                        type="button"
                        aria-pressed={selected}
                        className={cn(
                          "flex min-h-8 w-full items-center rounded-md px-2.5 py-1.5 text-left font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-ring",
                          selected
                            ? "bg-primary-soft text-primary"
                            : "text-foreground hover:bg-muted",
                        )}
                        onClick={() => pickModel(item)}
                      >
                        <span className="min-w-0 flex-1 truncate">{item}</span>
                      </button>
                    );
                  })
                )}
              </div>
            </Popover.Content>
          </Popover.Portal>
        )}
      </Popover.Root>
    </div>
  );
}
