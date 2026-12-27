import { useRef, useState, type RefObject } from "react";
import { MessageSquarePlus, PanelLeft, Search, Settings, TextCursorInput } from "lucide-react";
import { useGlobalShortcuts } from "../../hooks/use-global-shortcuts";
import { useSessionSearch, type SessionController } from "../../hooks/use-session-queries";
import { isImeComposing, isMacPlatform } from "../../lib/keyboard-bindings";
import { moveListFocus } from "../../lib/list-focus";
import { useUIStore } from "../../stores/ui-store";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";

type Props = {
  controller: SessionController;
  container: RefObject<HTMLElement | null>;
  onToggleSidebar: () => void;
  onShowConversation?: () => void;
  enabled?: boolean;
};

export function ChatCommands({
  controller,
  container,
  onToggleSidebar,
  onShowConversation,
  enabled = true,
}: Props) {
  const scope = controller.project?.id ?? "chat";
  const open = useUIStore((s) => s.commandScope === scope);
  const showCommands = useUIStore((s) => s.showCommands);
  const actions = [
    { label: "新建对话", key: "n", icon: MessageSquarePlus, run: () => controller.start() },
    {
      label: "聚焦输入框",
      key: "l",
      icon: TextCursorInput,
      run: () => {
        onShowConversation?.();
        requestAnimationFrame(() =>
          container.current
            ?.querySelector<HTMLElement>(
              "textarea[data-prompt-input], [aria-label='对话分类'] button",
            )
            ?.focus(),
        );
      },
    },
    { label: "切换侧边栏", key: "b", icon: PanelLeft, run: onToggleSidebar },
  ];
  useGlobalShortcuts(
    [
      { key: "k", mod: true, handler: () => showCommands(scope) },
      ...actions.map(({ key, run }) => ({ key, mod: true, handler: run })),
    ],
    { enabled: enabled && !open },
  );
  if (!enabled || !open) return null;
  return (
    <CommandPalette
      controller={controller}
      close={() => showCommands(null)}
      actions={[
        ...actions,
        {
          label: "打开设置",
          key: "",
          icon: Settings,
          run: () => useUIStore.getState().openAppSettings(),
        },
      ]}
    />
  );
}

function CommandPalette({
  controller,
  actions,
  close,
}: {
  controller: SessionController;
  actions: { label: string; key: string; icon: typeof Search; run: () => void }[];
  close: () => void;
}) {
  const [input, setInput] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const query = input.trim();
  const search = useSessionSearch(query, controller.project?.id);
  const matching = actions.filter((action) => action.label.includes(query));
  const rows = query ? search.data : controller.sessions.slice(0, 8);
  const modifier = isMacPlatform() ? "⌘" : "Ctrl+";
  function run(action: () => void) {
    close();
    action();
  }

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent size="md" className="gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">命令面板</DialogTitle>
        <DialogDescription className="sr-only">搜索会话或执行常用操作</DialogDescription>
        <div className="flex items-center gap-2 border-b border-border-subtle px-4 py-2">
          <Search className="size-icon-md shrink-0 text-muted-foreground" aria-hidden />
          <Input
            aria-label="搜索命令或会话"
            value={input}
            placeholder="搜索会话或操作"
            onChange={(event) => setInput(event.target.value)}
            className="border-0 bg-transparent px-0 focus-visible:outline-none"
            onKeyDown={(event) => {
              if (isImeComposing(event)) return;
              if (event.key === "Enter") {
                event.preventDefault();
                list.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.click();
              } else if (
                ["ArrowUp", "ArrowDown"].includes(event.key) &&
                moveListFocus(list.current, event.key, { selector: "button" })
              )
                event.preventDefault();
            }}
          />
          <kbd className="text-xs text-muted-foreground">Esc</kbd>
        </div>
        <div
          className="chat-scroll max-h-command-list overflow-y-auto p-2"
          ref={list}
          onKeyDown={(event) => {
            if (
              ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) &&
              moveListFocus(list.current, event.key, { selector: "button", wrap: false })
            )
              event.preventDefault();
          }}
        >
          {matching.map(({ label, icon: Icon, key, run: action }) => (
            <Button
              key={label}
              aria-label={label}
              aria-keyshortcuts={
                key ? `${isMacPlatform() ? "Meta" : "Control"}+${key.toUpperCase()}` : undefined
              }
              variant="ghost"
              className="w-full justify-start font-normal"
              onClick={() => run(action)}
            >
              <Icon />
              {label}
              {key && (
                <kbd className="ms-auto text-xs text-muted-foreground">
                  {modifier}
                  {key.toUpperCase()}
                </kbd>
              )}
            </Button>
          ))}
          <h3 className="px-3 pb-1.5 pt-3 text-xs font-medium text-muted-foreground">
            {query ? "会话搜索结果" : "最近会话"}
          </h3>
          {rows?.length ? (
            rows.map((row) => (
              <Button
                key={row.id}
                aria-label={row.title || "新对话"}
                variant="ghost"
                className="w-full justify-start font-normal"
                onClick={() => run(() => controller.select(row))}
              >
                <span className="truncate">{row.title || "新对话"}</span>
                <span className="ms-auto text-xs text-muted-foreground">
                  {new Date(row.updatedAt).toLocaleDateString()}
                </span>
              </Button>
            ))
          ) : (
            <p className="px-3 py-4 text-sm text-muted-foreground" role="status">
              {query && search.error
                ? String(search.error)
                : query && search.isPending
                  ? "正在搜索…"
                  : "没有匹配的会话"}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
