import { memo, useEffect, useState, type ReactNode } from "react";
import { Info, RotateCcw, Square, Trash2, X } from "lucide-react";
import type { PythonCodeRunRecord, PythonCodeRunTarget } from "../../types";
import { MarkdownRenderer } from "../markdown/MarkdownRenderer";
import { OutputBlock } from "../detail/OutputBlock";
import { StatusPill } from "../detail/StatusPill";
import { Button } from "../ui/button";
import {
  formatPythonRunDuration,
  formatPythonRunStartedAt,
  pythonRunSourceLabel,
} from "./python-run-meta";

interface PythonRunDrawerProps {
  target: PythonCodeRunTarget | null;
  record: PythonCodeRunRecord | null;
  running: boolean;
  onClose: () => void;
  onRun: (target: PythonCodeRunTarget) => void;
  onStop: (runId: string) => void;
  onClear: (target: PythonCodeRunTarget) => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="m-0 text-xs font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  );
}

export const PythonRunDrawer = memo(function PythonRunDrawer({
  target,
  record,
  running,
  onClose,
  onRun,
  onStop,
  onClear,
}: PythonRunDrawerProps) {
  const canRun = Boolean(target) && !running;

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!running || !record) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, record]);

  const duration = record ? formatPythonRunDuration(record, nowMs) : null;
  const startedAt = record ? formatPythonRunStartedAt(record) : null;
  const source = record ?? target;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-popover">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-foreground">Python 运行详情</span>
          <StatusPill domain="python" status={record ? record.status : "idle"} />
          {duration && (
            <span className="text-2xs tabular-nums text-muted-foreground">耗时 {duration}</span>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="关闭 Python 运行详情"
          title="关闭"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>

      {source && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 px-4 pt-3 text-2xs text-muted-foreground">
          <span>{pythonRunSourceLabel(source)}</span>
          {startedAt && <span>开始于 {startedAt}</span>}
        </div>
      )}

      <p className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-2xs leading-5 text-foreground-secondary">
        <Info className="mt-0.5 size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />
        <span>
          使用全应用共享 uv 虚拟环境执行；依赖会保留并跨运行复用，结果可能受已安装包影响。
        </span>
      </p>

      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-3">
        <Button
          type="button"
          size="sm"
          disabled={!canRun || !target}
          onClick={() => target && onRun(target)}
        >
          <RotateCcw aria-hidden="true" />
          {record ? "重新运行" : "运行"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!running || !record}
          onClick={() => record && onStop(record.runId)}
        >
          <Square aria-hidden="true" />
          停止
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="text-muted-foreground hover:text-destructive"
          disabled={!target || !record || running}
          onClick={() => target && onClear(target)}
        >
          <Trash2 aria-hidden="true" />
          清空记录
        </Button>
      </div>

      <div className="chat-scroll min-h-0 flex-1 space-y-5 overflow-y-auto border-t border-border-subtle px-4 py-4">
        {target ? (
          <>
            <Section title={`代码块 #${target.codeBlockIndex + 1}`}>
              <pre className="chat-scroll m-0 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border-subtle bg-surface p-3 font-mono text-xs leading-relaxed text-foreground">
                {target.code}
              </pre>
            </Section>

            {record?.errorReason && (
              <Section title="错误原因">
                <OutputBlock text={record.errorReason} tone="error" emptyHint="无错误信息" />
              </Section>
            )}

            <Section title="标准输出">
              <OutputBlock text={record?.stdout ?? ""} emptyHint="暂无标准输出" />
            </Section>

            <Section title="标准错误">
              <OutputBlock text={record?.stderr ?? ""} emptyHint="无错误输出" />
            </Section>

            <Section title="教学解释">
              {record?.explanationMarkdown ? (
                <MarkdownRenderer content={record.explanationMarkdown} variant="chat" />
              ) : (
                <p className="rounded-lg border border-dashed border-border-subtle px-3 py-4 text-center text-xs text-muted-foreground">
                  运行完成后会在这里显示结果解释。
                </p>
              )}
            </Section>
          </>
        ) : (
          <p className="py-10 text-center text-xs leading-6 text-muted-foreground">
            点击代码块右上角的运行按钮查看执行结果。
          </p>
        )}
      </div>
    </div>
  );
});
