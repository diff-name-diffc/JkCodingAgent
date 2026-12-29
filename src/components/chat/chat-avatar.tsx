import { UserRound } from "lucide-react";
import { cn } from "../../lib/cn";

interface ChatAvatarProps {
  role: "assistant" | "user";
  active?: boolean;
  hidden?: boolean;
  className?: string;
}

export function ChatAvatar({ role, active = false, hidden = false, className }: ChatAvatarProps) {
  if (role === "assistant") {
    return (
      <img
        src="/app-logo.png"
        alt=""
        aria-hidden="true"
        className={cn(
          "size-7 shrink-0 select-none rounded-lg border border-border-subtle object-cover shadow-xs",
          active && "border-primary",
          hidden && "invisible",
          className,
        )}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 select-none items-center justify-center rounded-lg border border-border-subtle bg-muted text-foreground-secondary",
        hidden && "invisible",
        className,
      )}
    >
      <UserRound className="size-3.5" strokeWidth={1.8} />
    </span>
  );
}
