import { AlertCircle, CheckCircle2, CircleDashed } from "lucide-react";
import { Badge } from "../ui/badge";

export type ProviderTestStatus = "untested" | "ok" | "failed";

const STATUS_META = {
  untested: { label: "未测试", variant: "neutral" as const, Icon: CircleDashed },
  ok: { label: "可用", variant: "success" as const, Icon: CheckCircle2 },
  failed: { label: "失败", variant: "danger" as const, Icon: AlertCircle },
};

export function StatusBadge({ status }: { status: ProviderTestStatus }) {
  const { label, variant, Icon } = STATUS_META[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  );
}
