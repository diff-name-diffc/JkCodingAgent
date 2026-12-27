import { useRef, type ReactNode, type KeyboardEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { readSpacing } from "../../lib/design-tokens";
import { cn } from "../../lib/cn";

/** 短列表保留原生 DOM，长列表按实际行高虚拟化。方向键定位到目标行的主操作。 */
export function VirtualList<T>({
  rows,
  rowKey,
  renderRow,
  label,
  className,
  children,
}: {
  rows: readonly T[];
  rowKey: (item: T) => string;
  renderRow: (item: T) => ReactNode;
  label: string;
  className?: string;
  children?: ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const virtual = rows.length > 40;
  const list = useVirtualizer({
    count: rows.length,
    enabled: virtual,
    getScrollElement: () => scroll.current,
    estimateSize: () => 14 * readSpacing(),
    getItemKey: (index) => rowKey(rows[index]),
    overscan: 6,
  });
  function moveFocus(event: KeyboardEvent<HTMLUListElement>) {
    if (event.defaultPrevented || !(event.target instanceof HTMLElement)) return;
    const current = event.target.closest<HTMLElement>("[data-index]");
    if (!current) return;
    const index = Number(current.dataset.index);
    const next =
      event.key === "ArrowDown"
        ? index + 1
        : event.key === "ArrowUp"
          ? index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? rows.length - 1
              : null;
    if (next === null || next < 0 || next >= rows.length) return;
    event.preventDefault();
    if (virtual) list.scrollToIndex(next, { align: "auto" });
    requestAnimationFrame(() =>
      scroll.current
        ?.querySelector<HTMLButtonElement>(`[data-index="${next}"] button:not(:disabled)`)
        ?.focus(),
    );
  }
  return (
    <div
      className={cn("chat-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2", className)}
      ref={scroll}
    >
      <ul
        role="list"
        aria-label={label}
        onKeyDown={moveFocus}
        className="relative"
        style={virtual ? { height: list.getTotalSize() } : undefined}
      >
        {virtual
          ? list.getVirtualItems().map((item) => (
              <li
                key={item.key}
                ref={list.measureElement}
                data-index={item.index}
                aria-posinset={item.index + 1}
                aria-setsize={rows.length}
                className="absolute start-0 top-0 w-full"
                style={{ transform: `translateY(${item.start}px)` }}
              >
                {renderRow(rows[item.index])}
              </li>
            ))
          : rows.map((item, index) => (
              <li data-index={index} key={rowKey(item)}>
                {renderRow(item)}
              </li>
            ))}
      </ul>
      {children}
    </div>
  );
}
