import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "../Toast";
import { publishSaveSource, registerSaveSource } from "./save-sources";

import {
  createAutoSaveQueue,
  type SaveOptions,
  type AutoSaveSourceError,
} from "../../lib/auto-save-queue";

export function useAutoSaveSource<T>({ id, read, save, onSaved }: SaveOptions<T> & { id: string }) {
  const [error, setError] = useState<AutoSaveSourceError | null>(null);
  const options = useRef({ read, save, onSaved });
  options.current = { read, save, onSaved };

  const queue = useMemo(() => {
    const source = createAutoSaveQueue<T>({
      onError: (message) => toast.error("保存失败：" + message),
      read: () => options.current.read(),
      save: (value) => options.current.save(value),
      onSaved: (value) => options.current.onSaved?.(value),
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
