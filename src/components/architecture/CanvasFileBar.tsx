import { useRef, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Check, ChevronDown, FilePlus2, FolderOpen, Pencil, Shapes, Trash2 } from "lucide-react";
import type { ArchitectureCanvasMeta } from "../../types/architecture";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Button } from "../ui/button";
import { ConfirmDialog } from "../settings/ConfirmDialog";
import { toast } from "../Toast";
import { canvasErrorMessage, revealCanvasFilePath } from "./canvas-files";
import { formatCanvasTime } from "./canvas-file-list";
import { CanvasNameDialog } from "./CanvasNameDialog";

export function CanvasFileBar({
  current,
  canvases,
  onOpen,
  onCreate,
  onRename,
  onDelete,
}: {
  current: { id: string | null; name: string };
  canvases: ArchitectureCanvasMeta[];
  onOpen: (canvasId: string) => void;
  onCreate: () => void;
  onRename: (name: string) => void;
  onDelete: (canvasId: string) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleting, setDeleting] = useState<ArchitectureCanvasMeta | null>(null);
  const openingDialogRef = useRef(false);

  const openDialogFromMenu = (openDialog: () => void) => {
    openingDialogRef.current = true;
    setMenuOpen(false);
    openDialog();
  };

  const handleReveal = async (canvasId: string) => {
    try {
      const path = await revealCanvasFilePath(canvasId);
      await revealItemInDir(path);
    } catch (error) {
      toast.error(`无法打开画板所在目录：${canvasErrorMessage(error)}`);
    }
  };

  return (
    <div className="absolute right-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-1 rounded-xl border border-border-subtle bg-popover/95 p-1 shadow-sm backdrop-blur-sm">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        title="新建画板"
        aria-label="新建画板"
        onClick={() => void onCreate()}
      >
        <FilePlus2 aria-hidden="true" />
      </Button>

      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            title="画板文件（⌘/Ctrl+S 保存）"
            aria-label={`当前画板 ${current.name}，打开画板菜单`}
            className="flex h-7 min-w-0 max-w-52 items-center gap-1.5 rounded-md px-2 text-xs text-foreground-secondary transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted"
          >
            <Shapes className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 truncate font-medium">{current.name}</span>
            <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="max-h-80 w-72 overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (openingDialogRef.current) {
              event.preventDefault();
              openingDialogRef.current = false;
            }
          }}
        >
          <DropdownMenuLabel>画板文件（{canvases.length}）</DropdownMenuLabel>
          {canvases.length === 0 ? (
            <p className="px-2.5 py-4 text-center text-xs text-muted-foreground">
              暂无已保存画板，开始绘制后自动保存
            </p>
          ) : (
            canvases.map((item) => (
              <div key={item.id} role="presentation" className="flex items-center gap-1">
                <DropdownMenuItem className="min-w-0 flex-1" onSelect={() => onOpen(item.id)}>
                  <Check
                    className={
                      item.id === current.id ? "size-3.5 text-primary" : "invisible size-3.5"
                    }
                    aria-hidden="true"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-xs font-medium">{item.name}</span>
                    <span className="text-[10px] font-normal text-muted-foreground">
                      {formatCanvasTime(item.updatedAt)}
                    </span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="w-8 shrink-0 justify-center px-0 text-muted-foreground"
                  aria-label={`在文件夹中显示 ${item.name}`}
                  title="在文件夹中显示"
                  onSelect={(event) => {
                    event.preventDefault();
                    void handleReveal(item.id);
                  }}
                >
                  <FolderOpen aria-hidden="true" />
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="w-8 shrink-0 justify-center px-0 text-muted-foreground focus:text-destructive"
                  aria-label={`删除画板 ${item.name}`}
                  title="删除画板"
                  onSelect={(event) => {
                    event.preventDefault();
                    openDialogFromMenu(() => setDeleting(item));
                  }}
                >
                  <Trash2 aria-hidden="true" />
                </DropdownMenuItem>
              </div>
            ))
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void onCreate()}>
            <FilePlus2 aria-hidden="true" />
            新建画板
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              openDialogFromMenu(() => setRenameOpen(true));
            }}
          >
            <Pencil aria-hidden="true" />
            重命名当前画板
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <CanvasNameDialog
        open={renameOpen}
        title="重命名画板"
        initialName={current.name}
        onCancel={() => setRenameOpen(false)}
        onSubmit={(name) => {
          setRenameOpen(false);
          void onRename(name);
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        title="删除画板"
        description={`删除后「${deleting?.name ?? ""}」的画板文件将从应用目录移除，此操作不可撤销。`}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (target) void onDelete(target.id);
        }}
      />
    </div>
  );
}
