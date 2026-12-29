import { useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, Plus, RefreshCw, Search } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import type { ModelCategory, ModelLibraryEntry } from "../../../types";
import { Button } from "../../ui/button";
import { cn } from "../../../lib/cn";
import { isImeComposing } from "../../../lib/keyboard-bindings";
import { moveListFocus } from "../../../lib/list-focus";

/** 拉取服务商 /models 列表并支持逐个或批量加入当前服务商。 */
export function FetchModelsButton({
  url,
  apiKey,
  existing,
  category,
  onAdd,
}: {
  url: string;
  apiKey: string;
  existing: ModelLibraryEntry[];
  category: ModelCategory;
  onAdd: (names: string[], category: ModelCategory) => void;
}) {
  const [open, setOpen] = useState(false);
  const [fetched, setFetched] = useState<string[] | null>(null);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const existingNames = useMemo(
    () => new Set(existing.map((entry) => entry.model.trim()).filter(Boolean)),
    [existing],
  );
  const filtered = useMemo(() => {
    if (!fetched) return [];
    const q = query.trim().toLowerCase();
    return q ? fetched.filter((item) => item.toLowerCase().includes(q)) : fetched;
  }, [fetched, query]);
  const remaining = filtered.filter((item) => !existingNames.has(item));

  async function load() {
    setFetching(true);
    setError(null);
    try {
      const list = await invoke<string[]>("dispatcher_fetch_models", {
        apiBase: url,
        apiKey,
      });
      setFetched(list);
      if (!list.length) setError("服务商未返回任何模型");
    } catch (cause) {
      setError(String(cause));
    } finally {
      setFetching(false);
    }
  }

  function handleTrigger() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setQuery("");
    void load();
  }

  return (
    <Popover.Root
      open={open}
      modal={false}
      onOpenChange={(next) => {
        if (!next) setOpen(false);
      }}
    >
      <Popover.Anchor asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={open}
          disabled={!url.trim() || fetching}
          title={!url.trim() ? "先填写 API 地址" : undefined}
          onClick={handleTrigger}
        >
          <RefreshCw
            className={cn(fetching && "motion-safe:animate-spin motion-reduce:animate-none")}
            aria-hidden="true"
          />
          获取模型
        </Button>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          aria-label="批量选择服务商模型"
          className="z-popover w-80 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-md backdrop-blur-glass motion-safe:animate-fade-in"
          align="start"
          sideOffset={6}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            searchRef.current?.focus();
          }}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setOpen(false);
            }
          }}
        >
          <div className="relative flex items-center border-b border-border-subtle px-3 focus-within:border-primary">
            <Search className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={searchRef}
              aria-label="搜索候选模型"
              className="h-control-lg pointer-coarse:min-h-control-touch min-w-0 flex-1 bg-transparent px-2 text-xs text-foreground outline-none placeholder:text-muted-foreground"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  if (
                    moveListFocus(listRef.current, "ArrowDown", {
                      selector: "[data-fetch-model-option]",
                    })
                  )
                    event.preventDefault();
                  return;
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  const first = remaining[0];
                  if (isImeComposing(event) || !first) return;
                  onAdd([first], category);
                }
              }}
              placeholder="搜索模型名称…"
              spellCheck={false}
            />
          </div>

          {fetching && (
            <p className="px-3 py-6 text-center text-xs text-muted-foreground" role="status">
              正在获取模型列表…
            </p>
          )}
          {!fetching && error && (
            <div className="space-y-3 px-3 py-4">
              <p role="alert" className="text-xs leading-5 text-destructive">
                {error}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
                重试
              </Button>
            </div>
          )}
          {!fetching && !error && fetched && (
            <>
              <div
                ref={listRef}
                role="group"
                aria-label="候选模型"
                className="chat-scroll max-h-56 overflow-y-auto p-1.5"
                onKeyDown={(event) => {
                  if (isImeComposing(event)) return;
                  if (
                    ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) &&
                    moveListFocus(listRef.current, event.key, {
                      selector: "[data-fetch-model-option]",
                      wrap: false,
                    })
                  )
                    event.preventDefault();
                }}
              >
                {!filtered.length ? (
                  <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                    没有匹配的模型
                  </div>
                ) : (
                  filtered.map((item) => {
                    const added = existingNames.has(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        data-fetch-model-option="true"
                        disabled={added}
                        aria-pressed={added}
                        className={cn(
                          "flex min-h-8 pointer-coarse:min-h-control-touch w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-xs focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-ring",
                          added
                            ? "cursor-default text-muted-foreground"
                            : "text-foreground hover:bg-muted",
                        )}
                        onClick={() => onAdd([item], category)}
                      >
                        <span className="min-w-0 flex-1 truncate" title={item}>
                          {item}
                        </span>
                        {added ? (
                          <Check className="size-icon-sm shrink-0 text-link" aria-label="已添加" />
                        ) : (
                          <Plus
                            className="size-icon-sm shrink-0 text-muted-foreground"
                            aria-hidden
                          />
                        )}
                      </button>
                    );
                  })
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-3 py-2">
                <span className="text-2xs text-muted-foreground">
                  共 {fetched.length} 个，点选即添加
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!remaining.length}
                  onClick={() => onAdd(remaining, category)}
                >
                  添加剩余 ({remaining.length})
                </Button>
              </div>
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
