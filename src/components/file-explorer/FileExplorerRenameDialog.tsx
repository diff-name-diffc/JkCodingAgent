import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { buildSiblingPath, getRelativePathDisplay } from "../../utils/filePaths";

type RenameTarget = {
  path: string;
  name: string;
  isDir: boolean;
};

function validateNextName(nextName: string) {
  if (!nextName.trim()) return "名称不能为空";
  if (nextName === "." || nextName === "..") return "名称不能是 . 或 ..";
  if (/[/\\]/.test(nextName)) return "名称不能包含路径分隔符";
  return null;
}

export function FileExplorerRenameDialog({
  projectPath,
  target,
  saving,
  onClose,
  onSubmit,
}: {
  projectPath: string;
  target: RenameTarget | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: (nextName: string) => void | Promise<void>;
}) {
  const [nextName, setNextName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const previewId = useId();
  const errorId = useId();

  useEffect(() => {
    if (!target) {
      setNextName("");
      setError(null);
      return;
    }
    setNextName(target.name);
    setError(null);
  }, [target]);

  const nextPathPreview = useMemo(() => {
    if (!target) return "";
    return buildSiblingPath(target.path, nextName.trim() || target.name);
  }, [nextName, target]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedName = nextName.trim();
    const nextError = validateNextName(trimmedName);
    if (nextError) {
      setError(nextError);
      inputRef.current?.focus();
      return;
    }
    setError(null);
    void onSubmit(trimmedName);
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        showCloseButton
        className="w-[min(480px,calc(100vw-2rem))]"
        onEscapeKeyDown={(event) => {
          if (saving) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (saving) event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
          inputRef.current?.select();
        }}
      >
        {target && (
          <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
            <DialogHeader>
              <DialogTitle>重命名{target.isDir ? "目录" : "文件"}</DialogTitle>
              <DialogDescription className="break-all font-mono text-[11px]">
                {getRelativePathDisplay(projectPath, target.path)}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 px-5 py-4">
              <div className="space-y-1.5">
                <label htmlFor={inputId} className="block text-xs font-medium text-foreground">
                  新名称
                </label>
                <Input
                  id={inputId}
                  ref={inputRef}
                  value={nextName}
                  onChange={(event) => {
                    setNextName(event.target.value);
                    if (error) setError(null);
                  }}
                  disabled={saving}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? `${previewId} ${errorId}` : previewId}
                  autoComplete="off"
                  spellCheck={false}
                />
                {error && (
                  <p id={errorId} className="text-xs leading-5 text-destructive" role="alert">
                    {error}
                  </p>
                )}
              </div>

              <div
                id={previewId}
                className="rounded-lg border border-border-subtle bg-muted/60 p-3"
              >
                <p className="text-[11px] text-muted-foreground">重命名后路径</p>
                <p className="mt-1 break-all font-mono text-xs text-foreground">
                  {getRelativePathDisplay(projectPath, nextPathPreview)}
                </p>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={saving}>
                取消
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? "重命名中…" : "确认重命名"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export type { RenameTarget };
