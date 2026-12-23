import { useCallback, useEffect, useId, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { SshMemoPayload } from "../../../types";
import { Button } from "../../ui/button";
import { Textarea } from "../../ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../ui/dialog";

const MEMO_MAX_CHARS = 8000;

export function SshMemoDialog({
  serverId,
  serverLabel,
  onClose,
}: {
  serverId: string;
  serverLabel: string;
  onClose: () => void;
}) {
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const inputId = useId();
  const counterId = useId();

  useEffect(() => {
    let cancelled = false;
    invoke<SshMemoPayload>("ssh_tool_get_memo", { serverId })
      .then((payload) => {
        if (cancelled) return;
        setContent(payload.content);
        setLoading(false);
      })
      .catch((unknownError) => {
        if (cancelled) return;
        setError(String(unknownError));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [serverId]);

  const save = useCallback(async () => {
    setSaving(true);
    setError(undefined);
    try {
      const payload = await invoke<SshMemoPayload>("ssh_tool_save_memo", {
        serverId,
        content,
      });
      setContent(payload.content);
      onClose();
    } catch (unknownError) {
      setError(String(unknownError));
    } finally {
      setSaving(false);
    }
  }, [serverId, content, onClose]);

  const charCount = [...content].length;
  const overLimit = charCount > MEMO_MAX_CHARS;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !saving) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        className="w-[min(640px,calc(100vw-2rem))]"
        onEscapeKeyDown={(event) => {
          if (saving) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (saving) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>运维备忘录 · {serverLabel || serverId}</DialogTitle>
          <DialogDescription>
            记录部署路径、特殊命令与长期有效解法；上限 {MEMO_MAX_CHARS}{" "}
            字符。请勿记录密码、密钥等凭据。
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <p className="py-10 text-center text-xs text-muted-foreground" role="status">
            正在加载备忘录…
          </p>
        ) : (
          <div className="space-y-2 px-5 py-4">
            <label htmlFor={inputId} className="block text-xs font-medium text-foreground">
              备忘录内容
            </label>
            <Textarea
              id={inputId}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              rows={14}
              spellCheck={false}
              aria-invalid={overLimit}
              aria-describedby={counterId}
              className="max-h-[55dvh] min-h-56 resize-y font-mono text-xs leading-relaxed"
              placeholder={
                "## 部署路径\n\n- /opt/app：应用代码\n\n## 特殊命令与操作方式\n\n- 重启服务：…"
              }
            />
            <p
              id={counterId}
              className={
                overLimit
                  ? "text-xs tabular-nums text-destructive"
                  : "text-xs tabular-nums text-muted-foreground"
              }
              role={overLimit ? "alert" : undefined}
            >
              {charCount} / {MEMO_MAX_CHARS} 字符
              {overLimit ? "（超出上限，无法保存）" : ""} · 清空内容并保存视为删除备忘录
            </p>
            {error && (
              <p
                className="rounded-md bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive"
                role="alert"
              >
                {error}
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button size="sm" disabled={loading || saving || overLimit} onClick={() => void save()}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
