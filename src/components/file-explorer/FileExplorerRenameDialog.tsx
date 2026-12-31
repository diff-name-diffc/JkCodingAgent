import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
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
import type { TreeNode } from "./tree";

export function FileExplorerRenameDialog({
  projectPath,
  target,
  onClose,
  onSubmit,
}: {
  projectPath: string;
  target: TreeNode;
  onClose: () => void;
  onSubmit: (nextPath: string) => Promise<void>;
}) {
  const [name, setName] = useState(target.name);
  const id = useId();
  const trimmed = name.trim();
  const invalid = !trimmed
    ? "名称不能为空"
    : trimmed === "." || trimmed === ".." || /[/\\]/.test(trimmed)
      ? "请输入不含路径分隔符的有效名称"
      : null;
  const rename = useMutation({ mutationFn: onSubmit });
  const error = invalid ?? (rename.isError ? String(rename.error) : "");
  const disabled = rename.isPending;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !disabled) onClose();
      }}
    >
      <DialogContent size="sm" showCloseButton={!disabled} dismissible={false}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!invalid && !disabled && trimmed !== target.name)
              rename.mutate(buildSiblingPath(target.path, trimmed));
          }}
        >
          <DialogHeader className="pr-10">
            <DialogTitle>重命名{target.is_dir ? "目录" : "文件"}</DialogTitle>
            <DialogDescription className="break-all font-mono text-xs">
              {getRelativePathDisplay(projectPath, target.path)}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 p-5">
            <label htmlFor={id} className="block text-sm font-medium">
              新名称
            </label>
            <Input
              id={id}
              value={name}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                setName(e.target.value);
                if (rename.isError) rename.reset();
              }}
              disabled={disabled}
              aria-invalid={!!error}
            />
            {error && (
              <p className="break-words text-xs text-destructive" role="alert">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={onClose} disabled={disabled}>
              取消
            </Button>
            <Button
              size="sm"
              type="submit"
              disabled={disabled || !!invalid || trimmed === target.name}
            >
              {disabled ? "正在重命名…" : "重命名"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
