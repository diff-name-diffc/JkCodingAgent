import { useRef, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Check, ChevronDown, FolderOpen, Pencil, Shapes, Trash2 } from "lucide-react";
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

export function CanvasFileBar({
  current,
  canvases,
  onOpen,
  onRename,
  onDelete,
}: {
  current: { id: string | null; name: string };
  canvases: ArchitectureCanvasMeta[];
  onOpen: (canvasId: string) => void;
  onRename: () => void;
  onDelete: (canvasId: string) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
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
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            title="画板文件（⌘/Ctrl+S 保存）"
            aria-label={`当前画板 ${current.name}，打开画板菜单`}
            className="min-w-0 max-w-52 shrink gap-1.5 px-2 data-[state=open]:bg-muted"
          >
            <Shapes className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 truncate font-medium">{current.name}</span>
            <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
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
                    <span className="text-2xs font-normal text-muted-foreground">
                      {formatCanvasTime(item.updatedAt)}
                    </span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="w-control-md shrink-0 justify-center px-0 pointer-coarse:w-control-touch text-muted-foreground"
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
                  className="w-control-md shrink-0 justify-center px-0 pointer-coarse:w-control-touch text-muted-foreground focus:text-destructive"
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
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              openDialogFromMenu(onRename);
            }}
          >
            <Pencil aria-hidden="true" />
            重命名当前画板
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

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
    </>
  );
}
