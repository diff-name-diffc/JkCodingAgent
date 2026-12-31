import { useId, useRef, useState, type FormEvent } from "react";
import { BUSINESS_TOOLS_OFF } from "./settings/tools/tool-selection";
import { ToolsTab } from "./settings/tools/ToolsTab";
import { FieldLabel } from "./settings/FieldLabel";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Switch } from "./ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

interface ChatCategoryCreateConfig {
  systemPrompt?: string;
  allowedTools?: string[];
}

interface CategoryFormProps {
  initialName: string;
  busy: boolean;
  onSubmit: (name: string, config?: ChatCategoryCreateConfig) => void;
  onClose: () => void;
  title: string;
  confirmLabel: string;
  showAgentConfig?: boolean;
}

export function ChatNewCategoryDialog({ open, ...props }: CategoryFormProps & { open: boolean }) {
  return open ? <CategoryForm {...props} /> : null;
}

function CategoryForm({
  initialName,
  busy,
  onSubmit,
  onClose,
  title,
  confirmLabel,
  showAgentConfig,
}: CategoryFormProps) {
  const [name, setName] = useState(initialName);
  const [prompt, setPrompt] = useState("");
  const [custom, setCustom] = useState(false);
  const [allowedTools, setAllowedTools] = useState([BUSINESS_TOOLS_OFF]);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    const systemPrompt = prompt.trim() || undefined;
    onSubmit(
      trimmed,
      systemPrompt || custom
        ? { systemPrompt, allowedTools: custom ? allowedTools : undefined }
        : undefined,
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        size={showAgentConfig ? "lg" : "sm"}
        showCloseButton
        dismissible={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
          input.current?.select();
        }}
      >
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <div className="chat-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            <div className="space-y-1.5">
              <label htmlFor={id} className="block">
                <FieldLabel label="分类名称" />
              </label>
              <Input
                id={id}
                ref={input}
                required
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如，代码审查"
              />
            </div>
            {showAgentConfig && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor={id + "-prompt"} className="block">
                    <FieldLabel label="系统提示词" />
                  </label>
                  <Textarea
                    id={id + "-prompt"}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    className="min-h-24 resize-y"
                    placeholder="留空使用默认提示词"
                  />
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-border-subtle pt-4">
                  <label htmlFor={id + "-tools"} className="min-w-0 cursor-pointer">
                    <FieldLabel label="自定义工具范围" />
                    <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                      {custom ? "仅启用下方勾选的工具。" : "使用默认分类的工具配置。"}
                    </span>
                  </label>
                  <Switch
                    id={id + "-tools"}
                    aria-label="自定义工具范围"
                    checked={custom}
                    onCheckedChange={setCustom}
                  />
                </div>
                {custom && (
                  <ToolsTab context="chat" allowedTools={allowedTools} onChange={setAllowedTools} />
                )}
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
