import { AlertTriangle, Check, Clock3, Loader2, Minus, X, type LucideIcon } from "lucide-react";
import { cn } from "../../lib/cn";
import { Badge, type BadgeProps } from "../ui/badge";
import { resolveStatusMeta, type StatusDomain, type StatusTone } from "./status-meta";

const TONE_ICON: Record<StatusTone, LucideIcon> = {
  success: Check,
  error: X,
  running: Loader2,
  warn: AlertTriangle,
  neutral: Minus,
  pending: Clock3,
};

const TONE_VARIANT: Record<StatusTone, NonNullable<BadgeProps["variant"]>> = {
  success: "success",
  error: "danger",
  running: "primary",
  warn: "warning",
  neutral: "neutral",
  pending: "outline",
};

interface StatusPillProps {
  domain: StatusDomain;
  status: string;
  label?: string;
  className?: string;
}

export function StatusPill({ domain, status, label, className }: StatusPillProps) {
  const meta = resolveStatusMeta(domain, status);
  const Icon = TONE_ICON[meta.tone];
  return (
    <Badge variant={TONE_VARIANT[meta.tone]} className={cn("font-normal", className)}>
      <Icon
        strokeWidth={2.2}
        className={
          meta.tone === "running"
            ? "motion-safe:animate-spin motion-reduce:animate-none"
            : undefined
        }
        aria-hidden="true"
      />
      {label ?? meta.label}
    </Badge>
  );
}
