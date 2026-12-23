import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "./ui/button";

interface Props {
  children: ReactNode;
  label?: string;
  fallback?: (error: Error, reset: () => void) => ReactNode;
  onClose?: () => void;
  closeLabel?: string;
}

interface State {
  error: Error | null;
}

function PanelErrorFallback({
  label,
  message,
  onRetry,
  onClose,
  closeLabel = "关闭面板",
}: {
  label: string;
  message: string;
  onRetry: () => void;
  onClose?: () => void;
  closeLabel?: string;
}) {
  return (
    <div className="flex h-full min-h-36 min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-background p-6 text-center">
      <span className="flex size-11 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
        <TriangleAlert className="size-5" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold text-foreground">{label}渲染出错</p>
      <p className="max-w-sm break-words text-xs leading-5 text-muted-foreground" role="alert">
        {message || "未知错误"}
      </p>
      <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          重试
        </Button>
        {onClose && (
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            {closeLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      `[ErrorBoundary${this.props.label ? ` – ${this.props.label}` : ""}]`,
      error,
      info.componentStack,
    );
  }

  reset = () => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(error, this.reset);

    return (
      <PanelErrorFallback
        label={this.props.label ?? "该面板"}
        message={error.message}
        onRetry={this.reset}
        onClose={this.props.onClose}
        closeLabel={this.props.closeLabel}
      />
    );
  }
}
