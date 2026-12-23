import { Bot, UserRound } from "lucide-react";
import { cn } from "../../lib/cn";

interface ChatAvatarProps {
  role: "assistant" | "user";
  active?: boolean;
  hidden?: boolean;
  className?: string;
}

export function ChatAvatar({ role, active = false, hidden = false, className }: ChatAvatarProps) {
  const Icon = role === "assistant" ? Bot : UserRound;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 select-none items-center justify-center rounded-lg border",
        role === "assistant"
          ? "border-primary-border bg-primary-soft text-primary"
          : "border-border-subtle bg-muted text-foreground-secondary",
        active && "border-primary",
        hidden && "invisible",
        className,
      )}
    >
      <Icon className="size-3.5" strokeWidth={1.8} />
    </span>
  );
}
