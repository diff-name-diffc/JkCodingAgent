import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "../Toast";
import { publishSaveSource, registerSaveSource } from "./save-sources";

/** 设置中心自动保存的统一 debounce 间隔。 */
export const AUTOSAVE_DELAY_MS = 400;

export interface AutoSaveSourceError {
  fieldId?: string;
  message: string;
}

interface SaveOptions<T> {
  read: () => T;
  save: (value: T) => Promise<T>;
  /** 仅当没有新编辑时回填服务端规范化后的值。 */
  onSaved: (value: T) => void;
}

interface SaveStatus {
  dirty: boolean;
  saving: boolean;
  error: AutoSaveSourceError | null;
  invalid: boolean;
}

/** 单写者队列。多个 flush 共享同一 Promise，直到最新版本落盘或失败。 */
export function createAutoSaveQueue<T>({
  read,
  save,
  onSaved,
  onStatus,
}: SaveOptions<T> & { onStatus: (status: SaveStatus) => void }) {
  let revision = 0;
  let fieldId: string | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<boolean> | null = null;
  let status: SaveStatus = { dirty: false, saving: false, error: null, invalid: false };

  function publish(patch: Partial<SaveStatus>) {
    status = { ...status, ...patch };
    onStatus(status);
  }

  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  async function drain(): Promise<boolean> {
    try {
      while (status.dirty && !status.invalid) {
        const writing = revision;
        try {
          const saved = await save(read());
          if (revision !== writing) continue;
          onSaved(saved);
          publish({ dirty: false });
        } catch (err) {
          // 已有更新版本则继续提交它，不用失效响应覆盖新编辑的状态。
          if (revision !== writing) continue;
          const message = String(err);
          publish({ error: { fieldId, message } });
          toast.error(`保存失败：${message}`);
          return false;
        }
      }
      return !status.invalid;
    } finally {
      inFlight = null;
      publish({ saving: false });
    }
  }

  function flush(): Promise<boolean> {
    clearTimer();
    if (inFlight) return inFlight;
    if (!status.dirty || status.invalid) return Promise.resolve(!status.invalid);
    // 先登记 Promise 再通知订阅者，避免同步监听中再次 flush 产生第二个写者。
    inFlight = Promise.resolve().then(drain);
    publish({ saving: true, error: null });
    return inFlight;
  }

  function scheduleSave(nextFieldId?: string) {
    revision++;
    fieldId = nextFieldId;
    clearTimer();
    publish({ dirty: true, error: null, invalid: false });
    if (!inFlight) timer = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
  }

  function reset(invalid: boolean) {
    revision++;
    clearTimer();
    publish({ dirty: invalid, error: null, invalid });
  }

  return {
    scheduleSave,
    flush,
    // 无效 JSON 要阻止旧的合法草稿自动落盘，直到修正或主动放弃。
    cancelPending: () => reset(true),
    discardPending: () => reset(false),
    getRevision: () => revision,
    getStatus: () => status,
  };
}

export function useAutoSaveSource<T>({ id, read, save, onSaved }: SaveOptions<T> & { id: string }) {
  const [error, setError] = useState<AutoSaveSourceError | null>(null);
  const options = useRef({ read, save, onSaved });
  options.current = { read, save, onSaved };

  const queue = useMemo(() => {
    const source = createAutoSaveQueue<T>({
      read: () => options.current.read(),
      save: (value) => options.current.save(value),
      onSaved: (value) => options.current.onSaved(value),
      onStatus: (status) => {
        setError(status.error);
        publishSaveSource(
          id,
          {
            // 格式错误或缺少凭据需要用户补全。此时重试同一个草稿没有意义。
            mode: status.invalid ? "manual" : "auto",
            dirty: status.dirty,
            saving: status.saving,
            hasError: Boolean(status.error),
          },
          source.flush,
        );
      },
    });
    return source;
  }, [id]);

  useEffect(() => {
    const unregister = registerSaveSource(id, queue.flush);
    return () => {
      const { dirty, saving, invalid, error } = queue.getStatus();
      if (saving || (dirty && !invalid && !error)) void queue.flush().finally(unregister);
      else unregister();
    };
  }, [id, queue]);

  return { ...queue, error };
}
