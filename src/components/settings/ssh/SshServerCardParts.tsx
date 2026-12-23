import { useEffect, useState } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip";
import { ApiKeyInput } from "../ApiKeyInput";
import { FieldLabel } from "../FieldLabel";
import { StatusBadge } from "../StatusBadge";
import type { ProviderTestRecord } from "../providers/provider-prefs";
import type { SshServerConfig } from "../../../types";
import { Input } from "../../ui/input";

export function TestStatusBadge({ record }: { record?: ProviderTestRecord }) {
  const status = !record ? "untested" : record.status === "ok" ? "ok" : "failed";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <StatusBadge status={status} />
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">
        {record
          ? `最后测试：${formatTimestamp(record.at)}（${record.status === "ok" ? "连接成功" : "连接失败"}）`
          : "尚未测试"}
      </TooltipContent>
    </Tooltip>
  );
}

export function Field({
  label,
  tip,
  error,
  children,
}: {
  label: string;
  tip?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <FieldLabel label={label} tip={tip} />
      {children}
      {error && (
        <p role="alert" className="text-xs leading-4 text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function CommitInput({
  value,
  onCommit,
  ...rest
}: {
  value: string;
  onCommit: (next: string) => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "onBlur" | "type">) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <Input
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
      {...rest}
    />
  );
}

export function CommitNumberInput({
  value,
  fallback,
  onCommit,
  ...rest
}: {
  value: number;
  fallback: number;
  onCommit: (next: number) => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "onBlur" | "type">) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <Input
      type="number"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const parsed = Number(draft) || fallback;
        if (parsed !== value) onCommit(parsed);
        else setDraft(String(value));
      }}
      {...rest}
    />
  );
}

export function CommitSecret({
  value,
  placeholder,
  onCommit,
}: {
  value: string;
  placeholder?: string;
  onCommit: (next: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <ApiKeyInput
      value={draft}
      placeholder={placeholder}
      onChange={setDraft}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
    />
  );
}

export function serverSummary(server: SshServerConfig): string {
  if (server.host.trim()) {
    const auth = server.username.trim() ? `${server.username}@` : "";
    const port = server.port && server.port !== 22 ? `:${server.port}` : "";
    return `${auth}${server.host}${port}`;
  }
  return server.description.trim() || "未配置";
}

function formatTimestamp(at: number): string {
  const date = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
