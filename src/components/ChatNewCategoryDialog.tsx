import { useCallback, useEffect, useId, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, Loader2, RefreshCw } from "lucide-react";
import type { AgentToolInfo } from "../types";
import { BUSINESS_TOOLS_OFF, TOOL_GROUPS } from "./settings/tools/tool-selection";
import { cn } from "../lib/cn";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

export interface ChatCategoryCreateConfig {
  systemPrompt?: string;
  allowedTools?: string[];
}

interface ChatNewCategoryDialogProps {
  open: boolean;
  initialName: string;
  onSubmit: (name: string, config?: ChatCategoryCreateConfig) => void;
  onClose: () => void;
  title: string;
  confirmLabel: string;
  showAgentConfig?: boolean;
}

export function ChatNewCategoryDialog({
  open,
  initialName,
  onSubmit,
  onClose,
  title,
  confirmLabel,
  showAgentConfig = false,
}: ChatNewCategoryDialogProps) {
  const [name, setName] = useState(initialName);
  const [systemPrompt, setSystemPrompt] = useState("");
  const [customTools, setCustomTools] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [availableTools, setAvailableTools] = useState<AgentToolInfo[]>([]);
  const [selectedTools, setSelectedTools] = useState<string[]>([]);
  const [loadingTools, setLoadingTools] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const promptId = useId();
  const customToolsId = useId();
  const advancedId = useId();

  useEffect(() => {
    if (open) {
      setName(initialName);
      setSystemPrompt("");
      setCustomTools(false);
      setShowAdvanced(false);
      setSelectedTools([]);
      setLoadError(null);
    }
  }, [open, initialName]);

  const loadTools = useCallback(async () => {
    if (!showAgentConfig) return;
    setLoadingTools(true);
    setLoadError(null);
    try {
      const tools = await invoke<AgentToolInfo[]>("aha_list_agent_tools", { context: "chat" });
      setAvailableTools(tools);
    } catch (error) {
      setLoadError(String(error));
    } finally {
      setLoadingTools(false);
    }
  }, [showAgentConfig]);

  useEffect(() => {
    if (open && showAgentConfig) void loadTools();
  }, [loadTools, open, showAgentConfig]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const config: ChatCategoryCreateConfig = {};
    const prompt = systemPrompt.trim();
    if (prompt) config.systemPrompt = prompt;
    if (customTools)
      config.allowedTools = selectedTools.length ? selectedTools : [BUSINESS_TOOLS_OFF];
    onSubmit(trimmed, Object.keys(config).length > 0 ? config : undefined);
  };

  function toggleTool(toolName: string) {
    setSelectedTools((prev) =>
      prev.includes(toolName) ? prev.filter((item) => item !== toolName) : [...prev, toolName],
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        showCloseButton
        size={showAgentConfig ? "lg" : "sm"}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
          inputRef.current?.select();
        }}
        aria-describedby={`${nameId}-hint`}
      >
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription id={`${nameId}-hint`}>
              分类决定新会话的提示词和工具范围。
            </DialogDescription>
          </DialogHeader>

          <div className="chat-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="space-y-1.5">
              <label htmlFor={nameId} className="block text-xs font-medium text-foreground">
                分类名称 <span className="text-destructive">*</span>
              </label>
              <Input
                id={nameId}
                ref={inputRef}
                required
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：代码审查、发布检查"
              />
            </div>

            {showAgentConfig && (
              <div className="space-y-3 rounded-lg border border-border-subtle bg-muted/40 p-3">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((value) => !value)}
                  className="flex w-full items-center justify-between gap-3 rounded-md py-1 text-left text-xs font-medium text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  aria-expanded={showAdvanced}
                  aria-controls={advancedId}
                >
                  <span>提示词与工具范围</span>
                  <ChevronDown
                    className={cn(
                      "size-4 text-muted-foreground transition-transform motion-reduce:transition-none",
                      showAdvanced && "rotate-180",
                    )}
                    aria-hidden="true"
                  />
                </button>

                {showAdvanced && (
                  <div id={advancedId} className="space-y-4 pt-1">
                    <div className="space-y-1.5">
                      <label
                        htmlFor={promptId}
                        className="block text-xs font-medium text-foreground"
                      >
                        系统提示词
                      </label>
                      <Textarea
                        id={promptId}
                        value={systemPrompt}
                        onChange={(event) => setSystemPrompt(event.target.value)}
                        placeholder="留空时使用该分类场景的默认提示词"
                        spellCheck={false}
                        className="min-h-32 resize-y text-xs"
                      />
                    </div>

                    <div className="space-y-3">
                      <label
                        htmlFor={customToolsId}
                        className="flex min-h-8 cursor-pointer items-center gap-2 text-xs font-medium text-foreground"
                      >
                        <input
                          id={customToolsId}
                          type="checkbox"
                          checked={customTools}
                          onChange={(event) => setCustomTools(event.target.checked)}
                          className="size-4 rounded-xs border-control-border"
                        />
                        自定义工具集合
                      </label>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="min-w-0 flex-1">
                          {customTools
                            ? `已选 ${selectedTools.length} / ${availableTools.length}，未选择时停用全部业务工具`
                            : "使用分类默认工具范围"}
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={loadTools}
                          disabled={loadingTools}
                        >
                          {loadingTools ? (
                            <Loader2
                              className="animate-spin motion-reduce:animate-none"
                              aria-hidden="true"
                            />
                          ) : (
                            <RefreshCw aria-hidden="true" />
                          )}
                          刷新
                        </Button>
                      </div>
                      {loadError && (
                        <p
                          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                          role="alert"
                        >
                          工具列表加载失败：{loadError}
                        </p>
                      )}
                      {customTools && (
                        <div className="chat-scroll grid max-h-52 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg border border-border-subtle bg-background p-2 sm:grid-cols-2">
                          {availableTools.map((tool) => {
                            const checked = selectedTools.includes(tool.name);
                            return (
                              <label
                                key={tool.name}
                                title={tool.description}
                                className={cn(
                                  "flex min-h-8 cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors",
                                  checked
                                    ? "border-primary-border bg-primary-soft text-primary"
                                    : "border-transparent text-foreground hover:bg-muted",
                                )}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleTool(tool.name)}
                                  className="size-3.5 shrink-0"
                                />
                                <span className="min-w-0 flex-1 break-all font-mono text-xs">
                                  <span className="block font-sans text-2xs text-muted-foreground">
                                    {TOOL_GROUPS[tool.group].title}
                                  </span>
                                  {tool.name}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" size="sm">
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
