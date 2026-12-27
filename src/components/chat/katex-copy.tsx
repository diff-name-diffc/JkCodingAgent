import { copyTextToClipboard } from "../../lib/clipboard-fallback";
import { toast } from "../Toast";
import { useCallback, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { Copy } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

interface KatexTarget {
  tex: string;
  element: HTMLElement;
}

interface KatexMenuState extends KatexTarget {
  x: number;
  y: number;
}

const COPIED_FLASH_CLASS = "ai-katex-copied";
const COPIED_FLASH_MS = 700;

function findKatexTarget(target: EventTarget | null): KatexTarget | null {
  if (!(target instanceof HTMLElement)) return null;
  const katex = target.closest<HTMLElement>(".katex");
  if (!katex) return null;
  const tex = katex.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
  if (!tex) return null;
  return { tex, element: katex };
}

function flashCopied(element: HTMLElement) {
  element.classList.add(COPIED_FLASH_CLASS);
  window.setTimeout(() => element.classList.remove(COPIED_FLASH_CLASS), COPIED_FLASH_MS);
}

function copyKatexTex({ tex, element }: KatexTarget) {
  void copyTextToClipboard(tex)
    .then(() => flashCopied(element))
    .catch((error) => toast.error("复制公式失败：" + String(error)));
}

interface KatexCopyContainerProps {
  onClick: (event: ReactMouseEvent<HTMLElement>) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  onMouseOver: (event: ReactMouseEvent<HTMLElement>) => void;
}

export function useKatexCopy(): {
  containerProps: KatexCopyContainerProps;
  menuElement: React.ReactNode;
} {
  const [menu, setMenu] = useState<KatexMenuState | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  const onClick = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    const found = findKatexTarget(event.target);
    if (found) copyKatexTex(found);
  }, []);

  const onContextMenu = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    const found = findKatexTarget(event.target);
    if (!found) return;
    event.preventDefault();
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMenu({ ...found, x: event.clientX, y: event.clientY });
  }, []);

  const onMouseOver = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    const katex =
      event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(".katex") : null;
    if (katex && !katex.title) katex.title = "点击复制公式源码，右键打开菜单";
  }, []);

  const menuElement = (
    <DropdownMenu
      open={Boolean(menu)}
      modal={false}
      onOpenChange={(open) => {
        if (!open) closeMenu();
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none fixed size-px"
          style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={2}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (previousFocusRef.current?.isConnected) previousFocusRef.current.focus();
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            if (menu) copyKatexTex(menu);
          }}
        >
          <Copy aria-hidden="true" />
          复制公式源码
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return { containerProps: { onClick, onContextMenu, onMouseOver }, menuElement };
}
