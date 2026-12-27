import { useCallback, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { SshAuditLog, SshToolsConfig } from "../../../types";
import { toast } from "../../Toast";
import { useAutoSaveSource } from "../use-auto-save-source";

export function useSshServersConfig() {
  const [config, setSnapshot] = useState<SshToolsConfig>({ servers: [] });
  const [audit, setAudit] = useState<SshAuditLog>({ records: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const latest = useRef<SshToolsConfig | null>(null);
  const loadId = useRef(0);

  const replace = useCallback((next: SshToolsConfig) => {
    latest.current = next;
    setSnapshot(next);
  }, []);

  const {
    scheduleSave: schedule,
    flush,
    getRevision,
    getStatus,
    cancelPending,
    discardPending,
    error: saveError,
  } = useAutoSaveSource<SshToolsConfig>({
    id: "ssh-servers",
    read: () => {
      if (!latest.current) throw new Error("SSH 配置尚未加载");
      return latest.current;
    },
    save: (value) => invoke<SshToolsConfig>("ssh_tool_save_config", { config: value }),
    onSaved: replace,
  });

  const setConfig = useCallback(
    (update: (prev: SshToolsConfig) => SshToolsConfig) => {
      if (!latest.current) {
        toast.error("SSH 配置尚未加载，请先刷新");
        return;
      }
      // 导入缺凭据的条目时页面暂不调度保存，也要使在途响应失效，保留未保存提示。
      cancelPending();
      replace(update(latest.current));
    },
    [cancelPending, replace],
  );

  const scheduleSave = useCallback(
    (fieldId?: string) => {
      if (latest.current) schedule(fieldId);
    },
    [schedule],
  );

  const loadConfig = useCallback(async () => {
    const id = ++loadId.current;
    setLoading(true);
    try {
      if (!(await flush()) || id !== loadId.current || getStatus().dirty) return;
      const revision = getRevision();
      setLoadError(null);
      const snapshot = await invoke<{ servers: SshToolsConfig["servers"]; audit: SshAuditLog }>(
        "ssh_tool_load_settings",
      );
      if (id !== loadId.current || revision !== getRevision()) return;
      replace({ servers: snapshot.servers });
      setAudit(snapshot.audit);
    } catch (err) {
      if (id === loadId.current) setLoadError(String(err));
    } finally {
      if (id === loadId.current) setLoading(false);
    }
  }, [flush, getRevision, getStatus, replace]);

  const discardAndReload = useCallback(() => {
    // 只有用户明确确认放弃时才清除本地草稿；重读失败时禁止把空列表写回。
    discardPending();
    latest.current = null;
    setSnapshot({ servers: [] });
    return loadConfig();
  }, [discardPending, loadConfig]);

  return {
    config,
    setConfig,
    audit,
    loading,
    loadError,
    saveError,
    scheduleSave,
    loadConfig,
    flush,
    incomplete: getStatus().invalid,
    discardAndReload,
  };
}
