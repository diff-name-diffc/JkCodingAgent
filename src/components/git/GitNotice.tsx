import { RefreshCw } from "lucide-react";
import { Button } from "../ui/button";

export function GitNotice({ error, retry }: { error: unknown; retry?: () => void }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="mx-2 mb-2 flex min-h-0 max-h-32 shrink-0 items-start gap-2 overflow-auto rounded-lg bg-destructive/5 p-2 text-xs leading-5 text-destructive"
    >
      <span className="min-w-0 flex-1 break-words">{String(error)}</span>
      {retry && (
        <Button variant="ghost" size="icon-sm" aria-label="重新加载" onClick={retry}>
          <RefreshCw aria-hidden />
        </Button>
      )}
    </div>
  );
}
