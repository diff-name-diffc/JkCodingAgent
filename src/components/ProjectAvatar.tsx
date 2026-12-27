import { cn } from "../lib/cn";

const avatarSizes = {
  xs: "size-icon-lg rounded-sm text-2xs",
  sm: "size-control-xs rounded-md text-2xs",
  lg: "size-control-xl rounded-lg text-sm",
};

export function ProjectAvatar({ name, size }: { name: string; size: keyof typeof avatarSizes }) {
  const initials =
    name.length >= 2
      ? (name[0] + (name.match(/[-_\s]([a-zA-Z])/)?.[1] ?? name[1])).toUpperCase()
      : name.slice(0, 2).toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center overflow-hidden border border-primary-border bg-primary-soft font-semibold tracking-tight text-primary",
        avatarSizes[size],
      )}
    >
      {initials}
    </span>
  );
}
