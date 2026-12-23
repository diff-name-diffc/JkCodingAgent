import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { ChevronDown, FolderOpen, NotebookPen, ShieldCheck, Trash2 } from "lucide-react";
import type { SshServerConfig } from "../../../types";
import { cn } from "../../../lib/cn";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../ui/tooltip";
import { FieldLabel } from "../FieldLabel";
import { TestButton } from "../TestButton";
import { Button } from "../../ui/button";
import { Switch } from "../../ui/switch";
import type { ProviderTestRecord } from "../providers/provider-prefs";
import { SshMemoDialog } from "./SshMemoDialog";
import { SSH_DEFAULT_COMMAND_TIMEOUT_SECS, SSH_MAX_COMMAND_TIMEOUT_SECS } from "./ssh-limits";
import {
  CommitInput,
  CommitNumberInput,
  CommitSecret,
  Field,
  serverSummary,
  TestStatusBadge,
} from "./SshServerCardParts";

/**
 * 单台 SSH 服务器的折叠卡片。文本字段失焦（值有变化时）通过 onUpdate 提交，
 * 由父组件统一 debounce 自动保存；开关类字段变更即提交。
 */
export function SshServerCard({
  server,
  expanded,
  testRecord,
  errorFieldId,
  errorMessage,
  onToggleExpand,
  onUpdate,
  onRemove,
  onTested,
}: {
  server: SshServerConfig;
  expanded: boolean;
  testRecord?: ProviderTestRecord;
  errorFieldId?: string;
  errorMessage?: string;
  onToggleExpand: () => void;
  onUpdate: (updater: (server: SshServerConfig) => SshServerConfig, fieldId?: string) => void;
  onRemove: () => void;
  onTested: (status: "ok" | "failed") => void;
}) {
  const fid = (field: string) => `ssh.server.${server.id}.${field}`;
  const fieldError = (field: string) => (errorFieldId === fid(field) ? errorMessage : undefined);

  const [hostKeyMismatch, setHostKeyMismatch] = useState(false);
  const [resettingHostKey, setResettingHostKey] = useState(false);
  const [memoOpen, setMemoOpen] = useState(false);
  const title = server.name.trim() || server.id || "未命名服务器";

  function runTest(resetHostKey: boolean) {
    return invoke<string>("ssh_tool_test_server_config", {
      server,
      resetHostKey,
    });
  }

  async function trustNewHostKey() {
    setResettingHostKey(true);
    try {
      await runTest(true);
      setHostKeyMismatch(false);
      onTested("ok");
    } catch {
      onTested("failed");
    } finally {
      setResettingHostKey(false);
    }
  }

  async function pickKeyFile() {
    const selected = await openDialog({
      directory: false,
      multiple: false,
      title: "选择 SSH 私钥文件（如 ~/.ssh/id_rsa、id_ed25519）",
    });
    if (typeof selected === "string" && selected.length > 0) {
      onUpdate((draft) => ({ ...draft, privateKeyPath: selected }), fid("privateKeyPath"));
    }
  }

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-border-subtle bg-card transition-colors",
        !server.enabled && "bg-muted/25",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 basis-56 items-center gap-2.5 rounded-md py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={onToggleExpand}
          aria-expanded={expanded}
        >
          <ChevronDown
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
              !expanded && "-rotate-90",
            )}
            aria-hidden="true"
          />
          <span
            className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground"
            title={title}
          >
            {title}
          </span>
          <span className="hidden shrink-0 font-mono text-[11px] text-muted-foreground lg:inline">
            {serverSummary(server)}
          </span>
        </button>

        <div className="flex flex-wrap shrink-0 items-center justify-end gap-1.5">
          <TestStatusBadge record={testRecord} />
          {!server.enabled && <span className="text-[11px] text-muted-foreground">已停用</span>}
          <Switch
            checked={server.enabled}
            aria-label={server.enabled ? `停用服务器 ${title}` : `启用服务器 ${title}`}
            title={server.enabled ? "已启用" : "已停用"}
            onCheckedChange={(next) =>
              onUpdate((draft) => ({ ...draft, enabled: next }), fid("enabled"))
            }
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!server.id.trim()}
            onClick={() => setMemoOpen(true)}
            title="运维备忘录：智能体运维这台服务器时读取与更新"
          >
            <NotebookPen aria-hidden="true" />
            备忘录
          </Button>
          <TestButton
            label="测试"
            disabled={!server.id.trim()}
            onTest={() =>
              runTest(false).catch((error: unknown) => {
                setHostKeyMismatch(String(error).includes("主机密钥"));
                throw error;
              })
            }
            onResult={(result) => {
              if (!result) return;
              if (result.status === "success") setHostKeyMismatch(false);
              onTested(result.status === "success" ? "ok" : "failed");
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            aria-label={`删除服务器 ${title}`}
            title="删除服务器"
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </div>

      {hostKeyMismatch && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-warning/25 bg-warning/5 px-3.5 py-2">
          <p className="m-0 text-xs leading-5 text-warning">主机密钥与已固定指纹不一致。</p>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-warning/40 text-warning hover:bg-warning/10 hover:text-warning"
                disabled={resettingHostKey}
                onClick={() => void trustNewHostKey()}
              >
                <ShieldCheck aria-hidden="true" />
                {resettingHostKey ? "更新中…" : "信任新主机密钥"}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-72">
              仅在确认服务器重建 /
              换机属于合法变更时点击，会删除旧指纹并以本次连接的主机公钥重新固定。
            </TooltipContent>
          </Tooltip>
        </div>
      )}

      {expanded && (
        <div className="space-y-4 border-t border-border-subtle p-4">
          <div className="space-y-1.5 rounded-lg border border-border-subtle bg-muted/30 px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <FieldLabel
                label="执行前审查"
                tip="开启后，智能体在这台服务器上执行的每条命令会先交由审查 AI 评估安全性，判定不通过或审查异常时阻断执行。"
              />
              <Switch
                checked={server.reviewEnabled}
                aria-label="执行前审查"
                onCheckedChange={(next) =>
                  onUpdate((draft) => ({ ...draft, reviewEnabled: next }), fid("reviewEnabled"))
                }
              />
            </div>
            {fieldError("reviewEnabled") && (
              <p role="alert" className="m-0 text-xs text-destructive">
                {fieldError("reviewEnabled")}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              label="名称"
              tip="服务器的显示名称，支持中文，仅用于界面展示；内部标识（id）由系统自动生成。"
              error={fieldError("name")}
            >
              <CommitInput
                value={server.name}
                placeholder="生产 Web 节点"
                maxLength={64}
                onCommit={(next) => onUpdate((draft) => ({ ...draft, name: next }), fid("name"))}
              />
            </Field>
            <Field label="描述" error={fieldError("description")}>
              <CommitInput
                value={server.description}
                placeholder="用途备注"
                onCommit={(next) =>
                  onUpdate((draft) => ({ ...draft, description: next }), fid("description"))
                }
              />
            </Field>
            <Field label="主机" error={fieldError("host")}>
              <CommitInput
                className="font-mono"
                value={server.host}
                placeholder="10.0.1.12"
                spellCheck={false}
                onCommit={(next) => onUpdate((draft) => ({ ...draft, host: next }), fid("host"))}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="端口" error={fieldError("port")}>
                <CommitNumberInput
                  className="font-mono"
                  value={server.port}
                  min={1}
                  max={65535}
                  fallback={22}
                  onCommit={(next) => onUpdate((draft) => ({ ...draft, port: next }), fid("port"))}
                />
              </Field>
              <Field label="用户名" error={fieldError("username")}>
                <CommitInput
                  className="font-mono"
                  value={server.username}
                  spellCheck={false}
                  onCommit={(next) =>
                    onUpdate((draft) => ({ ...draft, username: next }), fid("username"))
                  }
                />
              </Field>
            </div>
            <Field
              label="超时时间（秒）"
              tip="单条命令的硬超时。命令长时间没有输出不会提前中止；只有输出停在密码 / y-n 确认等交互提示符上超过 8 秒才会提前中止。"
              error={fieldError("defaultTimeoutSecs")}
            >
              <CommitNumberInput
                value={server.defaultTimeoutSecs}
                min={1}
                max={SSH_MAX_COMMAND_TIMEOUT_SECS}
                fallback={SSH_DEFAULT_COMMAND_TIMEOUT_SECS}
                onCommit={(next) =>
                  onUpdate(
                    (draft) => ({ ...draft, defaultTimeoutSecs: next }),
                    fid("defaultTimeoutSecs"),
                  )
                }
              />
            </Field>
            <Field
              label="最大输出字节"
              tip="命令输出超过该字节数后会被截断，避免超大输出占满上下文。"
              error={fieldError("maxOutputBytes")}
            >
              <CommitNumberInput
                value={server.maxOutputBytes}
                min={1024}
                max={1048576}
                fallback={65536}
                onCommit={(next) =>
                  onUpdate((draft) => ({ ...draft, maxOutputBytes: next }), fid("maxOutputBytes"))
                }
              />
            </Field>
          </div>

          <Field label="认证方式">
            <div
              role="group"
              aria-label="认证方式"
              className="inline-flex items-center rounded-lg border border-border-subtle bg-muted p-0.5"
            >
              {(
                [
                  { key: "password", label: "密码" },
                  { key: "key", label: "私钥文件" },
                ] as const
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={server.authMethod === option.key}
                  className={cn(
                    "h-7 rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                    server.authMethod === option.key
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() =>
                    onUpdate((draft) => ({ ...draft, authMethod: option.key }), fid("authMethod"))
                  }
                >
                  {option.label}
                </button>
              ))}
            </div>
          </Field>

          {server.authMethod === "password" ? (
            <Field label="密码" error={fieldError("password")}>
              <CommitSecret
                value={server.password}
                placeholder="SSH 登录密码"
                onCommit={(next) =>
                  onUpdate((draft) => ({ ...draft, password: next }), fid("password"))
                }
              />
            </Field>
          ) : (
            <>
              <Field label="私钥文件路径" error={fieldError("privateKeyPath")}>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-48 flex-1">
                    <CommitInput
                      className="font-mono"
                      value={server.privateKeyPath}
                      placeholder="~/.ssh/id_rsa"
                      spellCheck={false}
                      onCommit={(next) =>
                        onUpdate(
                          (draft) => ({ ...draft, privateKeyPath: next }),
                          fid("privateKeyPath"),
                        )
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void pickKeyFile()}
                  >
                    <FolderOpen aria-hidden="true" />
                    选择
                  </Button>
                </div>
              </Field>
              <Field
                label="私钥口令（可选）"
                tip="私钥文件本身有密码保护时填写；未加密的私钥留空即可。"
                error={fieldError("privateKeyPassphrase")}
              >
                <CommitSecret
                  value={server.privateKeyPassphrase}
                  placeholder="加密私钥的口令"
                  onCommit={(next) =>
                    onUpdate(
                      (draft) => ({ ...draft, privateKeyPassphrase: next }),
                      fid("privateKeyPassphrase"),
                    )
                  }
                />
              </Field>
            </>
          )}

          <Field
            label="标签"
            tip="用英文逗号分隔，便于智能体按用途筛选服务器，例如：prod, web。"
            error={fieldError("tags")}
          >
            <CommitInput
              value={server.tags.join(", ")}
              placeholder="prod, web"
              onCommit={(next) =>
                onUpdate(
                  (draft) => ({
                    ...draft,
                    tags: next
                      .split(",")
                      .map((tag) => tag.trim())
                      .filter(Boolean),
                  }),
                  fid("tags"),
                )
              }
            />
          </Field>
        </div>
      )}

      {memoOpen && (
        <SshMemoDialog
          serverId={server.id}
          serverLabel={server.name.trim() || server.id}
          onClose={() => setMemoOpen(false)}
        />
      )}
    </div>
  );
}
