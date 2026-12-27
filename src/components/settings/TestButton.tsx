import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, Loader2, Zap } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";

export function TestButton({
  onTest,
  disabled,
}: {
  onTest: () => Promise<string>;
  disabled?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const test = useMutation({
    mutationFn: async () => {
      const started = performance.now();
      const message = await onTest();
      return { message, latencyMs: Math.round(performance.now() - started) };
    },
    retry: false,
  });
  const failure = test.error?.message ?? String(test.error);

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setExpanded(false);
          test.mutate();
        }}
        disabled={disabled || test.isPending}
      >
        {test.isPending ? (
          <Loader2
            className="motion-safe:animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : (
          <Zap aria-hidden="true" />
        )}
        {test.isPending ? "测试中…" : "测试连接"}
      </Button>

      {test.isSuccess && (
        <Badge variant="success" title={test.data.message} role="status">
          {test.data.latencyMs} ms
        </Badge>
      )}

      {test.isError && (
        <div className="w-full space-y-2 sm:w-auto sm:max-w-full sm:flex-1">
          <button
            type="button"
            className="flex min-h-control-sm max-w-full items-center gap-1.5 rounded-md pointer-coarse:min-h-control-touch bg-destructive/10 px-2.5 py-1 text-left text-xs text-destructive hover:bg-destructive/15 focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => setExpanded((v) => !v)}
            title="点击展开完整错误"
            aria-expanded={expanded}
          >
            <span className="min-w-0 truncate">{summarizeError(failure)}</span>
            <ChevronDown
              className={cn(
                "size-3.5 shrink-0 motion-safe:transition-transform motion-reduce:transition-none",
                expanded && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>
          {expanded && (
            <pre className="chat-scroll m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-destructive/25 bg-destructive/5 p-2.5 font-mono text-2xs leading-4 text-destructive">
              {failure}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function summarizeError(message: string): string {
  const firstLine = message.split("\n").find((line) => line.trim()) ?? message;
  return firstLine.length > 60 ? `${firstLine.slice(0, 60)}…` : firstLine;
}
