import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Download, Plus, RefreshCw, Server } from "lucide-react";
import type { SshServerConfig } from "../../../types";
import { SshAuditRecordList } from "./SshAuditRecordList";
import { ConfirmDialog } from "../ConfirmDialog";
import { EmptyState } from "../../ui/empty-state";
import { Section } from "../Section";
import { toast } from "../../Toast";
import { SshImportDialog } from "./SshImportDialog";
import { SshServerCard } from "./SshServerCard";
import { SSH_DEFAULT_COMMAND_TIMEOUT_SECS } from "./ssh-limits";
import { useSshServersConfig } from "./use-ssh-servers-config";
import { Button } from "../../ui/button";
import { Badge } from "../../ui/badge";

const EMPTY_SERVER: SshServerConfig = {
  id: "",
  name: "",
  enabled: true,
  host: "",
  port: 22,
  username: "",
  password: "",
  authMethod: "password",
  privateKeyPath: "",
  privateKeyPassphrase: "",
  description: "",
  tags: [],
  defaultTimeoutSecs: SSH_DEFAULT_COMMAND_TIMEOUT_SECS,
  maxOutputBytes: 65536,
};

/** 服务器配置与执行记录。加载和自动保存由 useSshServersConfig 统一管理。 */
export function SshServersPage() {
  const ssh = useSshServersConfig();
  const { config, setConfig, loading, loadError, saveError, scheduleSave, loadConfig } = ssh;
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [expandedAudit, setExpandedAudit] = useState<string | null>(null);
  const [pendingDeleteServer, setPendingDeleteServer] = useState<SshServerConfig | null>(null);
  // 导入本机 ~/.ssh/config：非空时展示选择对话框。
  const [importEntries, setImportEntries] = useState<SshServerConfig[] | null>(null);
  const [importing, setImporting] = useState(false);
  // 每台服务器默认折叠，仅在用户展开或新增时展开其详细配置。
  const [expandedServers, setExpandedServers] = useState<Set<string>>(new Set());

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  function updateServer(
    id: string,
    update: (server: SshServerConfig) => SshServerConfig,
    fieldId: string,
  ) {
    setConfig(({ servers }) => ({
      servers: servers.map((server) => (server.id === id ? update(server) : server)),
    }));
    scheduleSave(fieldId);
  }

  function toggleServer(id: string) {
    setExpandedServers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addServer() {
    const id = nextServerId(config.servers);
    setConfig(({ servers }) => ({ servers: [...servers, { ...EMPTY_SERVER, id }] }));
    setExpandedServers((prev) => new Set(prev).add(id));
  }

  function removeServer(id: string) {
    setConfig(({ servers }) => ({ servers: servers.filter((server) => server.id !== id) }));
    setExpandedServers((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    scheduleSave();
  }

  async function openImport() {
    setImporting(true);
    try {
      const entries = await invoke<SshServerConfig[]>("ssh_tool_import_ssh_config");
      if (entries.length === 0) {
        toast.success("~/.ssh/config 中没有可导入的主机条目");
      } else {
        setImportEntries(entries);
      }
    } catch (err) {
      toast.error(`读取本机 SSH 配置失败：${String(err)}`);
    } finally {
      setImporting(false);
    }
  }

  function confirmImport(selected: SshServerConfig[]) {
    if (selected.length === 0) {
      setImportEntries(null);
      return;
    }
    const used = new Set(config.servers.map((server) => server.id));
    const appended = selected.map((entry) => {
      const id = uniqueImportServerId(entry.id || nextServerId(config.servers), used);
      used.add(id);
      return { ...entry, id };
    });
    setConfig(({ servers }) => ({ servers: [...servers, ...appended] }));
    setExpandedServers((prev) => new Set([...prev, ...appended.map((entry) => entry.id)]));
    setImportEntries(null);
    // 后端校验是全有或全无：缺凭据的条目保存必失败，还会连累整批配置。
    // 存在不完整条目时不立即触发保存（等用户补全凭据后的编辑再触发），
    // 并明确提示需要补全，避免用户只看到笼统的保存失败。
    const incompleteCount = selected.filter(
      (entry) =>
        (entry.authMethod === "password" && entry.password.trim() === "") ||
        (entry.authMethod === "key" && entry.privateKeyPath.trim() === ""),
    ).length;
    if (incompleteCount > 0) {
      toast.warning(
        `已导入 ${selected.length} 台服务器，其中 ${incompleteCount} 台需补全密码或密钥路径后才能保存`,
      );
    } else {
      scheduleSave();
      toast.success(`已导入 ${selected.length} 台服务器`);
    }
  }

  return (
    <div className="space-y-8">
      <Section
        id="ssh-servers"
        title="SSH 服务器"
        description="授权的 SSH 工具可在已启用的服务器上直接执行命令，并可用登录密码请求 sudo 提权。服务器配置全局共享，修改后自动保存到本机数据库。"
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadConfig()}
              disabled={loading || ssh.incomplete}
            >
              <RefreshCw
                className={
                  loading ? "motion-safe:animate-spin motion-reduce:animate-none" : undefined
                }
                aria-hidden="true"
              />
              {saveError ? "重试保存" : loadError ? "重试加载" : "刷新"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void openImport()}
              disabled={importing || loading || !!loadError}
              title="从 ~/.ssh/config 解析 Host 条目并导入"
            >
              <Download aria-hidden="true" />
              {importing ? "读取中…" : "导入本机配置"}
            </Button>
            <Button type="button" size="sm" disabled={loading || !!loadError} onClick={addServer}>
              <Plus aria-hidden="true" />
              添加服务器
            </Button>
          </div>

          {(ssh.incomplete || saveError) && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/25 bg-warning/5 px-3 py-2 text-xs"
            >
              <span className="min-w-0 grow basis-48 break-words text-warning">
                {saveError
                  ? `保存失败：${saveError.message}`
                  : "请补全主机、用户名和认证信息后再保存。"}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="ms-auto"
                disabled={loading}
                onClick={() => setConfirmDiscard(true)}
              >
                放弃修改并重新加载
              </Button>
            </div>
          )}

          {loadError && (
            <div
              role="alert"
              className="break-words rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              加载 SSH 服务器失败：{loadError}
            </div>
          )}

          {loading && config.servers.length === 0 ? (
            <div
              className="rounded-xl border border-border-subtle bg-card py-10 text-center text-xs text-muted-foreground"
              role="status"
            >
              正在加载 SSH 服务器…
            </div>
          ) : config.servers.length === 0 ? (
            !loadError && (
              <EmptyState
                className="rounded-xl border border-dashed border-border-subtle bg-card/60 py-8"
                icon={<Server />}
                title="还没有 SSH 服务器"
                headingLevel="h4"
                description="添加服务器或从本机 SSH 配置导入。"
              />
            )
          ) : (
            <div className="space-y-2.5">
              {config.servers.map((server) => (
                <SshServerCard
                  key={server.id}
                  server={server}
                  expanded={expandedServers.has(server.id)}
                  errorFieldId={saveError?.fieldId}
                  errorMessage={saveError?.message}
                  onToggleExpand={() => toggleServer(server.id)}
                  onUpdate={(updater, fieldId) => updateServer(server.id, updater, fieldId)}
                  onRemove={() => setPendingDeleteServer(server)}
                />
              ))}
            </div>
          )}
        </div>
      </Section>

      <Section
        id="ssh-audit"
        title="SSH 审计记录"
        description="保留最近 100 条记录，包括会话、命令和执行结果。"
        aside={
          <Badge variant="neutral" className="tabular-nums">
            {ssh.audit.records.length}/100
          </Badge>
        }
      >
        <div>
          <SshAuditRecordList
            records={ssh.audit.records}
            expandedAudit={expandedAudit}
            onExpandedAuditChange={setExpandedAudit}
          />
        </div>
      </Section>

      {importEntries && (
        <SshImportDialog
          entries={importEntries}
          existing={config.servers}
          onConfirm={confirmImport}
          onCancel={() => setImportEntries(null)}
        />
      )}

      <ConfirmDialog
        open={confirmDiscard}
        title="放弃 SSH 服务器修改？"
        description="未保存的服务器修改和导入条目将丢失，随后重新读取已保存的服务器列表。"
        confirmLabel="放弃并重新加载"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          setExpandedServers(new Set());
          void ssh.discardAndReload();
        }}
      />
      <ConfirmDialog
        open={pendingDeleteServer !== null}
        title="删除 SSH 服务器"
        description={
          pendingDeleteServer
            ? `删除后智能体将无法通过 SSH 连接到 ${pendingDeleteServer.username.trim() || "（未设置用户名）"}@${pendingDeleteServer.host.trim() || "（未设置主机）"}。`
            : ""
        }
        confirmLabel="删除"
        onConfirm={() => {
          if (pendingDeleteServer !== null) removeServer(pendingDeleteServer.id);
          setPendingDeleteServer(null);
        }}
        onCancel={() => setPendingDeleteServer(null)}
      />
    </div>
  );
}

function nextServerId(servers: SshServerConfig[]) {
  let index = servers.length + 1;
  let id = `server-${index}`;
  const used = new Set(servers.map((server) => server.id));
  while (used.has(id)) {
    index += 1;
    id = `server-${index}`;
  }
  return id;
}

// 与后端 ssh_tool 的 ID_MAX_LEN 保持一致：满长 id 冲突时追加 `-N` 后缀须先
// 为后缀预留空间，否则超长 id 会在保存时被后端校验整批拒绝。
const SSH_SERVER_ID_MAX_LEN = 64;

function uniqueImportServerId(base: string, used: Set<string>): string {
  if (!used.has(base)) return base;
  let suffix = 2;
  for (;;) {
    const suffixText = `-${suffix}`;
    const truncated = base.slice(0, SSH_SERVER_ID_MAX_LEN - suffixText.length);
    const candidate = `${truncated}${suffixText}`;
    if (!used.has(candidate)) return candidate;
    suffix += 1;
  }
}
