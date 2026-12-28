import { useState } from "react";
import { Cpu, Plug, Server, SquareTerminal, Wrench, X, type LucideIcon } from "lucide-react";
import { useUIStore, type SettingsPage } from "../stores/ui-store";
import { cn } from "../lib/cn";
import { useAhaSettings } from "./settings/use-aha-settings";
import { flushAllSaveSources, hasDirtySaveSources } from "./settings/save-sources";
import { SaveStatusIndicator } from "./settings/SaveStatusIndicator";
import { ConfirmDialog } from "./settings/ConfirmDialog";
import { KernelPage } from "./settings/KernelPage";
import { ToolsPage } from "./settings/ToolsPage";
import { ProvidersPage } from "./settings/providers/ProvidersPage";
import { SshServersPage } from "./settings/ssh/SshServersPage";
import { McpServersPage } from "./settings/mcp/McpServersPage";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";

const PAGES = [
  { tab: "providers", label: "模型", icon: Server },
  { tab: "tools", label: "工具", icon: Wrench },
  { tab: "ssh", label: "SSH", icon: SquareTerminal },
  { tab: "mcp", label: "MCP", icon: Plug },
  { tab: "kernel", label: "内核", icon: Cpu },
] as const satisfies { tab: SettingsPage["tab"]; label: string; icon: LucideIcon }[];

function SettingsContent({ page }: { page: SettingsPage }) {
  switch (page.tab) {
    case "providers":
      return <ProvidersPage initialCategory={page.providersCategory} />;
    case "tools":
      return <ToolsPage scope={page.scope} />;
    case "ssh":
      return <SshServersPage />;
    case "mcp":
      return <McpServersPage />;
    case "kernel":
      return <KernelPage />;
  }
}

export function AppSettingsDialog({ page, onClose }: { page: SettingsPage; onClose: () => void }) {
  const store = useAhaSettings();
  const navigate = useUIStore((s) => s.openAppSettings);
  const [confirming, setConfirming] = useState(false);
  const keepDraft = Boolean(store.saveError && !hasDirtySaveSources());

  async function switchPage(tab: SettingsPage["tab"]) {
    if (tab === page.tab) return;
    if (hasDirtySaveSources() && !(await flushAllSaveSources())) return;
    navigate({ tab });
  }

  // 页面局部的 SSH / MCP 编辑器会随切页卸载，必须先落盘。全局设置失败时可保留本次运行的草稿。
  async function close() {
    if (confirming) return;
    if (hasDirtySaveSources() && !(await flushAllSaveSources())) return;
    if (keepDraft || !(await store.flush())) setConfirming(true);
    else onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void close();
      }}
    >
      <DialogContent
        size="settings"
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          if (event.isComposing) return event.preventDefault();
          // 数字与 SSH 字段在失焦时提交，关闭前先将草稿交给自动保存队列。
          if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
        }}
        onInteractOutside={(event) => {
          const target = event.detail.originalEvent.target;
          if (confirming || (target instanceof Element && target.closest("[data-toast-viewport]")))
            event.preventDefault();
        }}
      >
        <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-border-subtle px-4 md:px-6">
          <DialogTitle className="me-auto text-lg font-semibold">设置</DialogTitle>
          {store.settings && <SaveStatusIndicator />}
          <Button variant="ghost" size="icon" aria-label="关闭设置" onClick={() => void close()}>
            <X aria-hidden />
          </Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            className="grid shrink-0 grid-cols-5 gap-1 border-b border-border-subtle bg-sidebar p-2 md:flex md:w-44 md:flex-col md:border-r md:border-b-0 md:p-3"
            aria-label="设置分类"
          >
            {PAGES.map(({ tab, label, icon: Icon }) => (
              <Button
                key={tab}
                variant="ghost"
                aria-current={page.tab === tab ? "page" : undefined}
                onClick={() => void switchPage(tab)}
                className={cn(
                  "h-control-lg min-w-0 gap-1.5 border border-transparent px-1 text-xs sm:gap-2 sm:text-sm md:justify-start md:px-3",
                  tab === page.tab &&
                    "border-primary-border bg-primary-soft font-semibold text-link hover:bg-primary-soft hover:text-link",
                )}
              >
                <Icon aria-hidden className="max-sm:hidden" />
                {label}
              </Button>
            ))}
          </nav>
          <div
            key={page.tab}
            className="chat-scroll min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6"
          >
            {store.loading ? (
              <p role="status" className="text-sm text-muted-foreground">
                正在加载设置…
              </p>
            ) : !store.settings ? (
              <EmptyState
                title="设置加载失败"
                description="未读取到完整配置，已暂停编辑。"
                action={<Button onClick={() => void store.retryLoad()}>重新加载</Button>}
              />
            ) : (
              <SettingsContent page={page} />
            )}
          </div>
        </div>
        <ConfirmDialog
          open={confirming}
          title="设置未保存"
          description="关闭后草稿只保留到本次应用退出。请在退出前重试保存。"
          confirmLabel="保留草稿并关闭"
          cancelLabel="继续编辑"
          danger={false}
          onConfirm={onClose}
          onCancel={() => setConfirming(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
