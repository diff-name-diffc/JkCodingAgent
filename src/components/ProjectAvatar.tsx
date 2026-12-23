import type React from "react";
import { cn } from "../lib/cn";

export function ProjectAvatar({
  name,
  size = 28,
  className,
  style: extraStyle,
}: {
  name: string;
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  const initials =
    name.length >= 2
      ? (name[0] + (name.match(/[-_\s]([a-zA-Z])/)?.[1] ?? name[1])).toUpperCase()
      : name.slice(0, 2).toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-lg border border-primary-border bg-primary-soft font-semibold tracking-tight text-primary",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.34)),
        ...extraStyle,
      }}
    >
      {initials}
    </span>
  );
}
