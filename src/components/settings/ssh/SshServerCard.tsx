import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, NotebookPen } from "lucide-react";
import type { SshServerConfig } from "../../../types";
import { toast } from "../../Toast";
import { Button } from "../../ui/button";
import { ChoiceGroup } from "../../ui/choice-group";
import { Input } from "../../ui/input";
import { ApiKeyInput } from "../ApiKeyInput";
import { ConnectionCard } from "../ConnectionCard";
import { Field } from "../FieldLabel";
import { NumberField } from "../NumberField";
import { TestButton } from "../TestButton";
import { SshMemoDialog } from "./SshMemoDialog";
import { SSH_DEFAULT_COMMAND_TIMEOUT_SECS, SSH_MAX_COMMAND_TIMEOUT_SECS } from "./ssh-limits";
import { testConnection } from "./test-connection";

type TextKey =
  | "name"
  | "description"
  | "host"
  | "username"
  | "privateKeyPath"
  | "password"
  | "privateKeyPassphrase"
  | "tags";

// 后端会清理首尾空格，保留正在输入的原文，失焦后才规范化。
function ServerInput({
  label,
  value,
  placeholder,
  secret,
  maxLength,
  onCommit,
}: {
  label: string;
  value: string;
  placeholder?: string;
  secret?: boolean;
  maxLength?: number;
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  function commit() {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  }
  return secret ? (
    <ApiKeyInput
      label={label}
      value={draft ?? value}
      placeholder={placeholder}
      onChange={setDraft}
      onBlur={commit}
    />
  ) : (
    <Input
      aria-label={label}
      value={draft ?? value}
      placeholder={placeholder}
      maxLength={maxLength}
      spellCheck={false}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
    />
  );
}

function serverSummary(server: SshServerConfig) {
  if (!server.host.trim()) return server.description.trim() || "未配置";
  const auth = server.username.trim() ? `${server.username}@` : "";
  const port = server.port !== 22 ? `:${server.port}` : "";
  return `${auth}${server.host}${port}`;
}

export function SshServerCard({
  server,
  expanded,
  errorFieldId,
  errorMessage,
  onToggleExpand,
  onUpdate,
  onRemove,
}: {
  server: SshServerConfig;
  expanded: boolean;
  errorFieldId?: string;
  errorMessage?: string;
  onToggleExpand: () => void;
  onUpdate: (updater: (server: SshServerConfig) => SshServerConfig, fieldId: string) => void;
  onRemove: () => void;
}) {
  const [memoOpen, setMemoOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const title = server.name.trim() || server.id;
  const fieldId = (key: keyof SshServerConfig) => `ssh.server.${server.id}.${key}`;
  const error = (key: keyof SshServerConfig) =>
    errorFieldId === fieldId(key) ? errorMessage : undefined;

  function update<K extends keyof SshServerConfig>(key: K, value: SshServerConfig[K]) {
    setRevision((v) => v + 1);
    onUpdate((prev) => ({ ...prev, [key]: value }), fieldId(key));
  }

  async function pickKeyFile() {
    try {
      const selected = await open({ title: "选择 SSH 私钥文件" });
      if (selected) update("privateKeyPath", selected);
    } catch (reason) {
      toast.error("无法选择私钥文件：" + String(reason));
    }
  }

  function textField(key: TextKey, label: string, placeholder?: string, tip?: string) {
    const input = (
      <ServerInput
        label={label}
        placeholder={placeholder}
        value={key === "tags" ? server.tags.join(", ") : server[key]}
        maxLength={key === "name" ? 64 : undefined}
        secret={key === "password" || key === "privateKeyPassphrase"}
        onCommit={(value) => {
          if (key === "tags")
            update(
              key,
              value
                .split(",")
                .map((tag) => tag.trim())
                .filter(Boolean),
            );
          else update(key, value);
        }}
      />
    );
    return (
      <Field label={label} tip={tip} error={error(key)}>
        {key === "privateKeyPath" ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 grow basis-48">{input}</div>
            <Button variant="outline" size="sm" onClick={() => void pickKeyFile()}>
              <FolderOpen aria-hidden />
              选择
            </Button>
          </div>
        ) : (
          input
        )}
      </Field>
    );
  }

  function numberField(
    key: "port" | "defaultTimeoutSecs" | "maxOutputBytes",
    label: string,
    max: number,
    defaultValue: number,
    tip?: string,
  ) {
    return (
      <NumberField
        label={label}
        tip={tip}
        range={{ min: 1, max }}
        value={server[key]}
        placeholder={String(defaultValue)}
        onCommit={(value) => update(key, value ?? defaultValue)}
        error={error(key)}
      />
    );
  }

  return (
    <ConnectionCard
      name={title}
      label={`服务器 ${title}`}
      summary={serverSummary(server)}
      enabled={server.enabled}
      expanded={expanded}
      onToggleExpand={onToggleExpand}
      onEnable={(enabled) => update("enabled", enabled)}
      onRemove={onRemove}
      actions={
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setMemoOpen(true)}
            title="智能体运维这台服务器时可读取与更新备忘录"
          >
            <NotebookPen aria-hidden />
            备忘录
          </Button>
          <TestButton key={revision} onTest={() => testConnection(server)} />
        </>
      }
    >
      {expanded && (
        <div className="@container space-y-4 border-t border-border-subtle p-4">
          <div className="grid grid-cols-1 gap-4 @sm:grid-cols-2">
            {textField("name", "名称", "生产 Web 节点")}
            {textField("description", "描述", "用途备注")}
            {textField("host", "主机", "10.0.1.12")}
            <div className="grid grid-cols-2 gap-3">
              {numberField("port", "端口", 65535, 22)}
              {textField("username", "用户名")}
            </div>
            {numberField(
              "defaultTimeoutSecs",
              "命令超时（秒）",
              SSH_MAX_COMMAND_TIMEOUT_SECS,
              SSH_DEFAULT_COMMAND_TIMEOUT_SECS,
              "单条命令的最长运行时间。交互提示可能提前中止命令。",
            )}
            {numberField(
              "maxOutputBytes",
              "最大输出字节",
              1048576,
              65536,
              "超过此长度的命令输出会被截断。",
            )}
          </div>
          <Field label="认证方式">
            <ChoiceGroup
              label="认证方式"
              value={server.authMethod}
              choices={[
                ["password", "密码"],
                ["key", "私钥文件"],
              ]}
              onChange={(value) => update("authMethod", value)}
            />
          </Field>
          {server.authMethod === "password" ? (
            textField("password", "密码", "SSH 登录密码")
          ) : (
            <>
              {textField("privateKeyPath", "私钥文件路径", "~/.ssh/id_ed25519")}
              {textField("privateKeyPassphrase", "私钥口令（可选）", "未加密时留空")}
            </>
          )}
          {textField("tags", "标签", "prod, web", "用英文逗号分隔，便于智能体筛选主机。")}
        </div>
      )}
      {memoOpen && (
        <SshMemoDialog
          serverId={server.id}
          serverLabel={title}
          onClose={() => setMemoOpen(false)}
        />
      )}
    </ConnectionCard>
  );
}
