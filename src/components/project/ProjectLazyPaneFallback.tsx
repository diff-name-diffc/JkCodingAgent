import { Loader2 } from "lucide-react";

export function ProjectLazyPaneFallback({ label = "加载中..." }: { label?: string }) {
  return (
    <div
      className="flex h-full min-h-24 w-full flex-1 items-center justify-center gap-2 bg-background text-xs text-muted-foreground"
      role="status"
    >
      <Loader2
        className="size-3.5 motion-safe:animate-spin text-primary motion-reduce:animate-none"
        aria-hidden="true"
      />
      <span>{label}</span>
    </div>
  );
}
