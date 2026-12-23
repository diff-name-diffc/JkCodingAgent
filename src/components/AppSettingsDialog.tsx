import { useCallback, useEffect, useState } from "react";
import {
  Cpu,
  Loader2,
  Plug,
  Server,
  Settings2,
  SquareTerminal,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { AhaSettingsProvider, useAhaSettingsStore } from "./settings/use-aha-settings";
import { flushAllSaveSources, hasDirtySaveSources } from "./settings/save-sources";
import { SaveStatusIndicator } from "./settings/SaveStatusIndicator";
import { ConfirmDialog } from "./settings/ConfirmDialog";
import { GeneralPage } from "./settings/GeneralPage";
import { ToolsPage } from "./settings/ToolsPage";
import { ProvidersPage } from "./settings/providers/ProvidersPage";
import { PurposesPage } from "./settings/providers/PurposesPage";
import { SshServersPage } from "./settings/ssh/SshServersPage";
import { McpServersPage } from "./settings/mcp/McpServersPage";
import type { ModelCategory } from "../types";
import { cn } from "../lib/cn";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";

export type SettingsNavKey = "general" | "providers" | "purposes" | "tools" | "mcp" | "ssh";
type NavItem = { key: SettingsNavKey; label: string; icon: LucideIcon };

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  { label: "通用", items: [{ key: "general", label: "通用", icon: Settings2 }] },
  {
    label: "模型",
    items: [
      { key: "providers", label: "模型服务", icon: Server },
      { key: "purposes", label: "模型用途", icon: Cpu },
    ],
  },
  {
    label: "能力连接",
    items: [
      { key: "tools", label: "工具", icon: Wrench },
      { key: "mcp", label: "MCP 服务器", icon: Plug },
      { key: "ssh", label: "SSH", icon: SquareTerminal },
    ],
  },
];
const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

function normalizeInitialTab(tab?: string): SettingsNavKey {
  switch (tab) {
    case "providers":
    case "purposes":
    case "tools":
    case "mcp":
    case "ssh":
    case "general":
      return tab;
    default:
      return "general";
  }
}

export function AppSettingsDialog({
  onClose,
  initialTab,
  initialProvidersCategory,
}: {
  onClose: () => void;
  initialTab?: string;
  initialProvidersCategory?: ModelCategory;
}) {
  const store = useAhaSettingsStore();
  const [activeNav, setActiveNav] = useState<SettingsNavKey>(() => normalizeInitialTab(initialTab));
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [providersCategory, setProvidersCategory] = useState<ModelCategory | null>(
    initialProvidersCategory ?? null,
  );

  useEffect(() => {
    if (initialTab) setActiveNav(normalizeInitialTab(initialTab));
  }, [initialTab]);

  useEffect(() => {
    if (initialProvidersCategory) setProvidersCategory(initialProvidersCategory);
  }, [initialProvidersCategory]);

  const requestClose = useCallback(() => {
    if (store.dirty || hasDirtySaveSources()) setConfirmingClose(true);
    else onClose();
  }, [store.dirty, onClose]);

  async function handleConfirmClose() {
    setConfirmingClose(false);
    if (store.dirty || hasDirtySaveSources()) {
      await Promise.all([
        store.dirty ? store.flush() : Promise.resolve(true),
        flushAllSaveSources(),
      ]);
    }
    onClose();
  }

  const activeItem = NAV_ITEMS.find((item) => item.key === activeNav)!;
  const ActiveIcon = activeItem.icon;

  return (
    <AhaSettingsProvider value={store}>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) requestClose();
        }}
      >
        <DialogContent
          className="h-[min(760px,calc(100dvh-3rem))] max-h-[90dvh] w-[min(1040px,calc(100vw-2rem))] flex-row gap-0 rounded-xl"
          aria-describedby={undefined}
          onInteractOutside={(event) => {
            if (confirmingClose) event.preventDefault();
            const target = event.detail.originalEvent.target as HTMLElement | null;
            if (target?.closest("[data-toast-viewport]")) event.preventDefault();
          }}
          onEscapeKeyDown={(event) => {
            if (confirmingClose) event.preventDefault();
          }}
        >
          <nav
            className="chat-scroll flex w-52 shrink-0 flex-col overflow-y-auto border-r border-border-subtle bg-sidebar px-3 py-4 max-sm:w-14 max-sm:px-2"
            aria-label="设置分类"
          >
            <div className="flex h-9 items-center gap-2 px-2 text-sm font-semibold text-foreground">
              <Settings2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="max-sm:hidden">应用设置</span>
            </div>
            {NAV_GROUPS.map((group) => (
              <div key={group.label} className="mt-4 space-y-1">
                <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground max-sm:hidden">
                  {group.label}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeNav === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      className={cn(
                        "flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                        active
                          ? "bg-primary-soft text-primary"
                          : "text-foreground-secondary hover:bg-muted hover:text-foreground",
                      )}
                      onClick={() => setActiveNav(item.key)}
                      aria-current={active ? "page" : undefined}
                      title={item.label}
                    >
                      <Icon className="size-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                      <span className="truncate max-sm:hidden">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <section className="flex min-w-0 flex-1 flex-col bg-popover">
            <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border-subtle px-5">
              <DialogTitle className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                <ActiveIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate">{activeItem.label}</span>
              </DialogTitle>
              <div className="flex shrink-0 items-center gap-2">
                <SaveStatusIndicator />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={requestClose}
                  aria-label="关闭设置"
                  title="关闭"
                >
                  <X />
                </Button>
              </div>
            </div>

            <div className="chat-scroll min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
              {store.loading ? (
                <div
                  className="flex h-48 items-center justify-center gap-2 text-xs text-muted-foreground"
                  role="status"
                >
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  正在加载设置…
                </div>
              ) : (
                <>
                  {activeNav === "general" && <GeneralPage />}
                  {activeNav === "providers" && (
                    <ProvidersPage
                      key={providersCategory ?? "default"}
                      initialCategory={providersCategory ?? undefined}
                    />
                  )}
                  {activeNav === "purposes" && (
                    <PurposesPage
                      onNavigateProviders={(category) => {
                        setProvidersCategory(category);
                        setActiveNav("providers");
                      }}
                    />
                  )}
                  {activeNav === "tools" && <ToolsPage />}
                  {activeNav === "mcp" && <McpServersPage />}
                  {activeNav === "ssh" && <SshServersPage />}
                </>
              )}
            </div>
          </section>

          <ConfirmDialog
            open={confirmingClose}
            title="有未保存的修改"
            description="部分修改尚未保存或仍在保存中。关闭前将先完成保存。"
            confirmLabel="保存并关闭"
            cancelLabel="继续编辑"
            danger={false}
            onConfirm={() => void handleConfirmClose()}
            onCancel={() => setConfirmingClose(false)}
          />
        </DialogContent>
      </Dialog>
    </AhaSettingsProvider>
  );
}
