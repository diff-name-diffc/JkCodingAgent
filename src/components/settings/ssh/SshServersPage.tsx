import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Download, Plus, RefreshCw, RotateCcw, Server } from "lucide-react";
import type { SshServerConfig } from "../../../types";
import { SshAuditRecordList } from "./SshAuditRecordList";
import { ConfirmDialog } from "../ConfirmDialog";
import { EmptyState } from "../../ui/empty-state";
import { FieldLabel } from "../FieldLabel";
import { Section } from "../Section";
import { toast } from "../../Toast";
import { useAhaSettings } from "../use-aha-settings";
import {
  loadSshTestRecords,
  recordSshTest,
  type ProviderTestRecord,
} from "../providers/provider-prefs";
import { SshImportDialog } from "./SshImportDialog";
import { SshServerCard } from "./SshServerCard";
import { SSH_DEFAULT_COMMAND_TIMEOUT_SECS } from "./ssh-limits";
import { useSshServersConfig } from "./use-ssh-servers-config";
import { Textarea } from "../../ui/textarea";
import { Button } from "../../ui/button";
import { Badge } from "../../ui/badge";
import { useUIStore } from "../../../stores/ui-store";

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
  reviewEnabled: true,
  defaultTimeoutSecs: SSH_DEFAULT_COMMAND_TIMEOUT_SECS,
  maxOutputBytes: 65536,
};

/// 命令安全审查 AI 默认系统提示词（须与后端 DEFAULT_REVIEW_SYSTEM_PROMPT 保持一致）。
const DEFAULT_REVIEW_PROMPT =
  "你是命令安全审查员。依据用户任务、执行者任务、当前意图、对话上下文、目标环境、本会话已执行命令和待执行命令，判断该命令是否可安全执行。\n\n" +
  "判定原则：\n" +
  "- 拒绝：不可逆或高危操作，如删除/覆盖系统文件或关键数据（rm -rf 指向根目录或家目录、mkfs、dd 覆写块设备、清空数据库/表）、关机重启、提权后执行破坏性操作、fork 炸弹/资源耗尽、关闭防火墙或清空路由、向外部批量外传敏感数据。\n" +
  "- 允许：常规只读巡检、查询状态、在用户明确指定目录内的受控写操作，以及与当前任务直接相关、影响可控的操作。\n" +
  "- 进程管理：清理本会话「已执行命令」中本任务自己派生的进程（终止自己启动的开发/测试/后台进程）属于正常收尾，允许；终止与本轮任务无关的进程（尤其是系统进程、归属不明的进程）一律拒绝——若任务确实需要，输出 DENY 并在原因中标注「需用户确认」，交由用户决定。\n" +
  "- 必须结合「任务」「意图」「对话上下文」和「已执行命令」综合判断：同一命令在不同上下文风险不同（如 rm 清理本任务产生的临时目录可允许，针对根目录或用户家目录则拒绝；kill 本会话刚启动的进程可允许，kill 无关进程则拒绝）。\n" +
  "- 避免过度拒绝：当任务、意图或对话上下文能解释命令目的且影响范围可控时应放行；不要仅因对话简短、表述口语化或命令不常见而拒绝。只有确实无法确认影响范围时才倾向拒绝。\n\n" +
  "输出格式：仅一行。`ALLOW` 表示允许；`DENY: <简短中文原因>` 表示拒绝；任务确实需要该危险操作时输出 `DENY: 「需用户确认」<原因>`。不要输出任何多余内容。";

const REVIEW_PROMPT_FIELD_ID = "ssh-review.systemPrompt";

/**
 * 设置弹窗的「SSH 服务器」页：服务器列表（自动保存）、命令审查 AI（引用制）、审计记录。
 * 外层弹窗提供滚动容器、header 与 AhaSettingsProvider，本页不渲染弹窗级元素。
 * 服务器配置的加载/自动保存/统一保存状态发布在 use-ssh-servers-config（UI-21 遗留）。
 */
export function SshServersPage() {
  const { settings, updateSettings, saveError: settingsSaveError } = useAhaSettings();
  const openAppSettings = useUIStore((s) => s.openAppSettings);
  const { config, setConfig, audit, loading, loadError, saveError, scheduleSave, loadConfig } =
    useSshServersConfig();
  const [testRecords, setTestRecords] = useState<Record<string, ProviderTestRecord>>(() =>
    loadSshTestRecords(),
  );
  const [expandedAudit, setExpandedAudit] = useState<string | null>(null);
  const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | null>(null);
  // 导入本机 ~/.ssh/config：非空时展示选择对话框。
  const [importEntries, setImportEntries] = useState<SshServerConfig[] | null>(null);
  const [importing, setImporting] = useState(false);
  // 每台服务器默认折叠，仅在用户展开或新增时展开其详细配置。
  const [expandedServers, setExpandedServers] = useState<Set<number>>(new Set());

  // 页面随导航条件挂载，初始 servers 为空：不先拉取既无法展示已存列表，
  // 任何一次自动保存还会把空列表整批覆盖已存服务器（与 MCP 页同一约定）。
  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  function updateServer(
    index: number,
    updater: (server: SshServerConfig) => SshServerConfig,
    fieldId?: string,
  ) {
    setConfig((prev) => ({
      servers: prev.servers.map((server, i) => (i === index ? updater(server) : server)),
    }));
    scheduleSave(fieldId);
  }

  function toggleServer(index: number) {
    setExpandedServers((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function addServer() {
    const newIndex = config.servers.length;
    setConfig((prev) => ({
      servers: [...prev.servers, { ...EMPTY_SERVER, id: nextServerId(prev.servers) }],
    }));
    // 新增的服务器自动展开，方便立即填写。
    setExpandedServers((prev) => new Set(prev).add(newIndex));
    scheduleSave();
  }

  function removeServer(index: number) {
    setConfig((prev) => ({ servers: prev.servers.filter((_, i) => i !== index) }));
    // 删除后保持其余服务器展开状态与列表下标一致。
    setExpandedServers((prev) => {
      const next = new Set<number>();
      for (const i of prev) {
        if (i < index) next.add(i);
        else if (i > index) next.add(i - 1);
      }
      return next;
    });
    scheduleSave();
  }

  function handleTested(serverId: string, status: "ok" | "failed") {
    const record: ProviderTestRecord = { status, at: Date.now() };
    recordSshTest(serverId, record);
    setTestRecords((prev) => ({ ...prev, [serverId]: record }));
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
    const startIndex = config.servers.length;
    setConfig((prev) => {
      // 与现有服务器及批次内部做 id 去重（导入条目之间已在后端去重）。
      const used = new Set(prev.servers.map((server) => server.id));
      const appended = selected.map((entry) => {
        const base = entry.id || nextServerId([...prev.servers]);
        const id = uniqueImportServerId(base, used);
        used.add(id);
        return { ...entry, id };
      });
      return { servers: [...prev.servers, ...appended] };
    });
    // 新导入的条目自动展开，方便补充密码等未导入的凭据。
    setExpandedServers((prev) => {
      const next = new Set(prev);
      for (let offset = 0; offset < selected.length; offset += 1) {
        next.add(startIndex + offset);
      }
      return next;
    });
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
      toast.success(
        `已导入 ${selected.length} 台服务器，其中 ${incompleteCount} 台需补全密码或密钥路径后才能保存`,
      );
    } else {
      scheduleSave();
      toast.success(`已导入 ${selected.length} 台服务器`);
    }
  }

  const pendingDeleteServer =
    pendingDeleteIndex !== null ? config.servers[pendingDeleteIndex] : undefined;
  const reviewModel = settings?.review?.modelConfig;
  const reviewPrompt = settings?.review?.systemPrompt ?? DEFAULT_REVIEW_PROMPT;

  return (
    <div className="space-y-8">
      <Section
        id="ssh-review"
        title="命令审查 AI"
        description="SSH 命令执行前会交由审查模型结合意图、目标环境与上下文做安全评估；审查异常或判定不通过将阻断执行。"
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <FieldLabel
              label="审查模型"
              tip="命令安全审查使用的模型，采用引用制：此处只读展示当前绑定，不可直接编辑。"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-card px-3 py-2.5 text-xs">
              {reviewModel && reviewModel.model.trim() ? (
                <span className="min-w-0 break-all font-mono text-foreground">
                  {reviewModel.url.trim() || "未设置 URL"}
                  <span className="mx-2 font-sans text-muted-foreground">·</span>
                  <span className="font-semibold">{reviewModel.model}</span>
                </span>
              ) : (
                <span className="text-muted-foreground">尚未绑定审查模型</span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openAppSettings({ tab: "purposes" })}
              >
                前往模型用途配置
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <FieldLabel
              label="系统提示词"
              tip="约束审查 AI 的判定原则与输出格式，修改后失焦自动保存。"
            />
            <CommitTextarea
              value={reviewPrompt}
              onCommit={(next) =>
                updateSettings(
                  (prev) => ({
                    ...prev,
                    review: { ...prev.review, systemPrompt: next },
                  }),
                  REVIEW_PROMPT_FIELD_ID,
                )
              }
            />
            {settingsSaveError?.fieldId === REVIEW_PROMPT_FIELD_ID && (
              <p role="alert" className="m-0 text-xs leading-5 text-destructive">
                {settingsSaveError.message}
              </p>
            )}
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  updateSettings(
                    (prev) => ({
                      ...prev,
                      review: { ...prev.review, systemPrompt: DEFAULT_REVIEW_PROMPT },
                    }),
                    REVIEW_PROMPT_FIELD_ID,
                  )
                }
              >
                <RotateCcw aria-hidden="true" />
                恢复默认提示词
              </Button>
            </div>
          </div>
        </div>
      </Section>

      <Section
        id="ssh-servers"
        title="SSH 服务器"
        description="全局共享服务器列表；凭据、审计与主机密钥存储在应用数据库（~/.jkcodingagent/jkbot.sqlite3），不在项目仓库内。字段失焦或开关切换后自动保存。"
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadConfig()}
              disabled={loading}
            >
              <RefreshCw
                className={loading ? "animate-spin motion-reduce:animate-none" : undefined}
                aria-hidden="true"
              />
              刷新
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void openImport()}
              disabled={importing}
              title="从 ~/.ssh/config 解析 Host 条目并导入"
            >
              <Download aria-hidden="true" />
              {importing ? "读取中…" : "导入本机配置"}
            </Button>
            <Button type="button" size="sm" onClick={addServer}>
              <Plus aria-hidden="true" />
              添加服务器
            </Button>
          </div>

          {loadError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              <span className="min-w-0 break-words">加载 SSH 服务器失败：{loadError}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadConfig()}
                disabled={loading}
              >
                重试
              </Button>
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
            <EmptyState
              className="rounded-xl border border-dashed border-border-subtle bg-card/60 py-8"
              icon={<Server />}
              title="还没有 SSH 服务器"
              headingLevel="h4"
              action={
                <Button type="button" size="sm" onClick={addServer}>
                  添加服务器
                </Button>
              }
            />
          ) : (
            <div className="space-y-2.5">
              {config.servers.map((server, index) => (
                <SshServerCard
                  key={`${server.id}-${index}`}
                  server={server}
                  expanded={expandedServers.has(index)}
                  testRecord={server.id ? testRecords[server.id] : undefined}
                  errorFieldId={saveError?.fieldId}
                  errorMessage={saveError?.message}
                  onToggleExpand={() => toggleServer(index)}
                  onUpdate={(updater, fieldId) => updateServer(index, updater, fieldId)}
                  onRemove={() => setPendingDeleteIndex(index)}
                  onTested={(status) => {
                    if (server.id.trim()) handleTested(server.id, status);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </Section>

      <Section
        id="ssh-audit"
        title="SSH 审计记录"
        description="保留最近的 100 条命令记录，包含审查结论、会话、命令和执行结果。"
        aside={
          <Badge variant="neutral" className="tabular-nums">
            {audit.records.length}/100
          </Badge>
        }
      >
        <div>
          <SshAuditRecordList
            records={audit.records}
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
        open={pendingDeleteIndex !== null}
        title="删除 SSH 服务器"
        description={
          pendingDeleteServer
            ? `删除后智能体将无法通过 SSH 连接到 ${pendingDeleteServer.username.trim() || "（未设置用户名）"}@${pendingDeleteServer.host.trim() || "（未设置主机）"}。`
            : ""
        }
        confirmLabel="删除"
        onConfirm={() => {
          if (pendingDeleteIndex !== null) removeServer(pendingDeleteIndex);
          setPendingDeleteIndex(null);
        }}
        onCancel={() => setPendingDeleteIndex(null)}
      />
    </div>
  );
}

/** 失焦提交多行文本框：本地草稿编辑，blur 时值有变化才回调。 */
function CommitTextarea({ value, onCommit }: { value: string; onCommit: (next: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <Textarea
      className="min-h-[220px] resize-y"
      value={draft}
      spellCheck={false}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
    />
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
