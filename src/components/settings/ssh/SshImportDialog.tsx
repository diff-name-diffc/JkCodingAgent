import { memo, useCallback, useMemo, useState } from "react";
import { KeyRound, Lock } from "lucide-react";
import type { SshServerConfig } from "../../../types";
import { cn } from "../../../lib/cn";
import { Button } from "../../ui/button";
import { Badge } from "../../ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../ui/dialog";

const ImportEntryRow = memo(function ImportEntryRow({
  index,
  entry,
  checked,
  duplicated,
  onToggle,
}: {
  index: number;
  entry: SshServerConfig;
  checked: boolean;
  duplicated: boolean;
  onToggle: (index: number) => void;
}) {
  const authLabel = entry.authMethod === "key" ? "私钥" : "密码";
  return (
    <label
      className={cn(
        "flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
        duplicated ? "opacity-60" : "cursor-pointer hover:bg-muted",
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={duplicated}
        onChange={() => onToggle(index)}
        className="size-4 shrink-0 rounded"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-xs font-medium text-foreground">
            {entry.name || entry.id}
          </span>
          {entry.authMethod === "key" ? (
            <KeyRound className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <Lock className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          {duplicated && <Badge variant="neutral">已存在</Badge>}
        </span>
        <span className="truncate font-mono text-[11px] text-muted-foreground">
          {entry.username ? `${entry.username}@` : ""}
          {entry.host}
          {entry.port !== 22 ? `:${entry.port}` : ""}
          {` · ${authLabel}认证`}
        </span>
      </span>
    </label>
  );
});

export function SshImportDialog({
  entries,
  existing,
  onConfirm,
  onCancel,
}: {
  entries: SshServerConfig[];
  existing: SshServerConfig[];
  onConfirm: (selected: SshServerConfig[]) => void;
  onCancel: () => void;
}) {
  const duplicated = useMemo(() => {
    const ids = new Set(existing.map((server) => server.id));
    const endpoints = new Set(existing.map(endpointKey));
    return entries.map((entry) => ids.has(entry.id) || endpoints.has(endpointKey(entry)));
  }, [entries, existing]);

  const [selected, setSelected] = useState<Set<number>>(
    () => new Set(entries.map((_, index) => index).filter((index) => !duplicated[index])),
  );

  const handleToggle = useCallback((index: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);

  const selectedCount = selected.size;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent showCloseButton className="w-[min(560px,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle>导入本机 SSH 配置</DialogTitle>
          <DialogDescription>
            从 ~/.ssh/config 解析出 {entries.length}{" "}
            台主机；密码等凭据不会被导入，导入后可在列表中补充。
          </DialogDescription>
        </DialogHeader>

        <div className="px-5 py-4">
          <div
            className="chat-scroll flex max-h-72 flex-col gap-1 overflow-y-auto rounded-lg border border-border-subtle p-1.5"
            role="group"
            aria-label="可导入的 SSH 主机"
          >
            {entries.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                ~/.ssh/config 中没有可解析的主机
              </p>
            ) : (
              entries.map((entry, index) => (
                <ImportEntryRow
                  key={`${entry.id}-${index}`}
                  index={index}
                  entry={entry}
                  checked={selected.has(index)}
                  duplicated={duplicated[index]}
                  onToggle={handleToggle}
                />
              ))
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onCancel}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={selectedCount === 0}
            onClick={() => onConfirm(entries.filter((_, index) => selected.has(index)))}
          >
            {selectedCount > 0 ? `导入（${selectedCount}）` : "导入选中项"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function endpointKey(server: SshServerConfig): string {
  return `${server.username.trim()}@${server.host.trim()}:${server.port}`;
}
