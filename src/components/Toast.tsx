import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, AlertTriangle, CheckCircle2, X, type LucideIcon } from "lucide-react";
import type React from "react";
import { cn } from "../lib/cn";

type ToastKind = "success" | "error" | "warning";

const TOAST_CAP = 4;

export type ToastItem = {
  id: number;
  kind: ToastKind;
  message: string;
};

let toasts: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

/** Errors remain visible until dismissed; transient confirmations auto-dismiss. */
export function toastDurationMs(kind: ToastKind): number | null {
  if (kind === "error") return null;
  return kind === "success" ? 3000 : 6000;
}

export function mergeToastList(prev: ToastItem[], next: ToastItem, cap = TOAST_CAP): ToastItem[] {
  return [...prev.filter((t) => !(t.kind === next.kind && t.message === next.message)), next].slice(
    -cap,
  );
}

function emit() {
  listeners.forEach((listener) => listener());
}

function dismiss(id: number) {
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }
  if (toasts.some((t) => t.id === id)) {
    toasts = toasts.filter((t) => t.id !== id);
    emit();
  }
}

function push(kind: ToastKind, message: string) {
  for (const item of toasts) {
    if (item.kind === kind && item.message === message) {
      const timer = timers.get(item.id);
      if (timer) clearTimeout(timer);
      timers.delete(item.id);
    }
  }
  const id = nextId++;
  toasts = mergeToastList(toasts, { id, kind, message });
  emit();
  const duration = toastDurationMs(kind);
  if (duration !== null) {
    timers.set(
      id,
      setTimeout(() => dismiss(id), duration),
    );
  }
}

export const toast = {
  success: (message: string) => push("success", message),
  error: (message: string) => push("error", message),
  warning: (message: string) => push("warning", message),
  dismiss,
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): ToastItem[] {
  return toasts;
}

const KIND_META: Record<ToastKind, { Icon: LucideIcon; iconClass: string; borderClass: string }> = {
  success: {
    Icon: CheckCircle2,
    iconClass: "text-success",
    borderClass: "border-success/35",
  },
  warning: {
    Icon: AlertTriangle,
    iconClass: "text-warning",
    borderClass: "border-warning/35",
  },
  error: {
    Icon: AlertCircle,
    iconClass: "text-destructive",
    borderClass: "border-destructive/40",
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const items = useSyncExternalStore(subscribe, getSnapshot);
  return (
    <>
      {children}
      {createPortal(
        <section
          aria-label="通知"
          data-toast-viewport=""
          data-radix-aria-hidden-exclude=""
          className={cn(
            "pointer-events-none fixed inset-x-4 top-14 z-toast mx-auto flex w-toast flex-col gap-2",
            items.length === 0 && "hidden",
          )}
        >
          {items.map((item) => {
            const meta = KIND_META[item.kind];
            const Icon = meta.Icon;
            return (
              <div
                key={item.id}
                role={item.kind === "error" ? "alert" : "status"}
                aria-atomic="true"
                className={cn(
                  "pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-popover backdrop-blur-glass backdrop-saturate-150 p-3 text-popover-foreground shadow-md motion-safe:animate-fade-in",
                  meta.borderClass,
                )}
              >
                <Icon className={cn("mt-0.5 size-4 shrink-0", meta.iconClass)} aria-hidden="true" />
                <p className="min-w-0 flex-1 break-words text-xs leading-5 text-foreground">
                  {item.message}
                </p>
                <button
                  type="button"
                  onClick={() => toast.dismiss(item.id)}
                  aria-label="关闭通知"
                  className="-mr-1 -mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-control-touch pointer-coarse:min-w-control-touch"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </section>,
        document.body,
      )}
    </>
  );
}
