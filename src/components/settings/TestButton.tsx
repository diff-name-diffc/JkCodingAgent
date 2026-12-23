import { useRef, useState } from "react";
import { ChevronDown, Loader2, Zap } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";

type TestState =
  | { status: "idle" }
  | { status: "testing" }
  | { status: "success"; message: string; latencyMs: number }
  | { status: "error"; message: string };

export type TestResult = Extract<TestState, { status: "success" | "error" }> | null;

export function TestButton({
  onTest,
  disabled,
  label = "测试连接",
  onResult,
}: {
  onTest: () => Promise<string>;
  disabled?: boolean;
  label?: string;
  onResult?: (result: TestResult) => void;
}) {
  const [state, setState] = useState<TestState>({ status: "idle" });
  const [expanded, setExpanded] = useState(false);
  const runRef = useRef(0);

  async function handleClick() {
    const run = ++runRef.current;
    setState({ status: "testing" });
    setExpanded(false);
    const startedAt = performance.now();
    try {
      const message = await onTest();
      if (runRef.current !== run) return;
      const result: TestState = {
        status: "success",
        message,
        latencyMs: Math.round(performance.now() - startedAt),
      };
      setState(result);
      onResult?.(result);
    } catch (error) {
      if (runRef.current !== run) return;
      const result: TestState = { status: "error", message: String(error) };
      setState(result);
      onResult?.(result);
    }
  }

  const testing = state.status === "testing";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => void handleClick()}
        disabled={disabled || testing}
      >
        {testing ? (
          <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : (
          <Zap aria-hidden="true" />
        )}
        {testing ? "测试中…" : label}
      </Button>

      {state.status === "success" && (
        <Badge variant="success" title={state.message} role="status">
          {state.latencyMs} ms
        </Badge>
      )}

      {state.status === "error" && (
        <div className="w-full space-y-2 sm:w-auto sm:max-w-full sm:flex-1">
          <button
            type="button"
            className="flex max-w-full items-center gap-1.5 rounded-md bg-destructive/10 px-2.5 py-1 text-left text-xs text-destructive transition-colors hover:bg-destructive/15 focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => setExpanded((v) => !v)}
            title="点击展开完整错误"
            aria-expanded={expanded}
          >
            <span className="min-w-0 truncate">{summarizeError(state.message)}</span>
            <ChevronDown
              className={cn(
                "size-3.5 shrink-0 transition-transform motion-reduce:transition-none",
                expanded && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>
          {expanded && (
            <pre className="chat-scroll m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-destructive/25 bg-destructive/5 p-2.5 font-mono text-[11px] leading-4 text-destructive">
              {state.message}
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
