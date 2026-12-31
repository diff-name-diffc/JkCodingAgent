import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { FolderOpen, Loader2, SlidersHorizontal, X } from "lucide-react";
import type { ChatSession, McpStatus, Project } from "../../types";
import { useConversationModel } from "./model-selector";
import { getMcpConnectionStatus } from "../../hooks/use-mcp-status";
import { openKernelThread, useKernelThreadStore } from "../../kernel/thread-store";
import { editDraft } from "../../stores/composer-store";
import { useUIStore } from "../../stores/ui-store";
import { StatusPill } from "../detail/StatusPill";
import { KernelMessageList } from "../kernel-chat/KernelMessageList";
import { PythonRunDrawer } from "../python-run/PythonRunDrawer";
import { useAhaSettings } from "../settings/use-aha-settings";
import { Button } from "../ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../ui/sheet";
import { PromptInput } from "./prompt-input";
import { usePythonRunController } from "./usePythonRunController";

export interface McpControl {
  status: McpStatus | null;
  checking: boolean;
  error: unknown;
  onOpen: () => void;
}

interface Props {
  session: ChatSession;
  project?: Project;
  categoryName?: string;
  leading?: ReactNode;
  mcp?: McpControl;
  onClose?: () => void;
}

function ConversationHeader({ session, project, categoryName, leading, mcp, onClose }: Props) {
  const running = useKernelThreadStore((state) => state.threads[session.id]?.running);
  const { setActiveChatCategoryId } = useAhaSettings();
  const title = session.title.trim() || "新对话";
  return (
    <header className="@container flex min-h-12 shrink-0 flex-wrap items-center gap-1 border-b border-border-subtle bg-sidebar backdrop-blur-glass backdrop-saturate-150 px-3 py-1.5 pointer-coarse:min-h-14">
      {leading}
      <div className="flex min-w-0 grow basis-28 items-center gap-2">
        {categoryName && (
          <span className="hidden max-w-32 truncate rounded-md border border-primary-border bg-primary-subtle px-2 py-1 text-xs text-link @md:inline">
            {categoryName}
          </span>
        )}
        <h1 className="truncate text-sm font-semibold" title={title}>
          {title}
        </h1>
        {running && (
          <Loader2
            className="size-icon-sm shrink-0 text-primary motion-safe:animate-spin"
            role="status"
            aria-label="运行中"
          />
        )}
      </div>
      <div className="ms-auto flex items-center gap-1">
        {mcp && (
          <Button
            variant="ghost"
            size="sm"
            className="gap-1 px-1.5"
            title={
              mcp.error
                ? String(mcp.error)
                : project
                  ? "查看 MCP 连接"
                  : "配置当前分类的 MCP 工具与连接"
            }
            onClick={mcp.onOpen}
          >
            MCP
            {mcp.error ? (
              <span className="text-destructive">异常</span>
            ) : (
              <StatusPill
                domain="connection"
                status={getMcpConnectionStatus(mcp.status, mcp.checking)}
              />
            )}
          </Button>
        )}
        {!project && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="会话文件"
            title="会话文件"
            onClick={() => useUIStore.getState().showSessionFiles(session.id)}
          >
            <FolderOpen />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label="配置工具"
          title="配置工具与提示词"
          onClick={() => {
            if (!project) setActiveChatCategoryId(session.category || null);
            useUIStore
              .getState()
              .openAppSettings({ tab: "tools", scope: project ? "project" : "chat" });
          }}
        >
          <SlidersHorizontal />
        </Button>
        {onClose && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="收起会话"
            title="收起会话"
            onClick={onClose}
          >
            <X />
          </Button>
        )}
      </div>
    </header>
  );
}

export function Conversation(props: Props) {
  const { session, project, categoryName } = props;
  const { id } = session;
  const input = useRef<HTMLTextAreaElement>(null);
  const model = useConversationModel(project ? "projectChat" : "chatChat");
  const python = usePythonRunController(id);
  const pythonRunner = useMemo(
    () => ({
      records: python.records,
      onRun: python.run,
      onInspect: python.inspect,
    }),
    [python.records, python.run, python.inspect],
  );

  useEffect(() => {
    void openKernelThread(id);
  }, [id]);

  return (
    <section
      className="flex h-full min-h-0 min-w-0 grow flex-col overflow-hidden"
      aria-label="当前会话"
    >
      <ConversationHeader {...props} />
      <KernelMessageList
        threadId={id}
        modelLibraryId={model.activeEntryId}
        emptyState={
          project
            ? {
                title: project.name,
                copy: "从当前项目的代码、文件和 Git 变更开始。",
                prompts: ["梳理项目入口和主要模块", "检查尚未提交的改动", "说明如何在本地运行测试"],
              }
            : {
                title: categoryName ?? "新对话",
                copy: "直接提问，或附上需要一起分析的文件和图片。",
                prompts: [
                  "帮我分析日志里的异常",
                  "把这段资料整理成行动清单",
                  "解释这段代码的执行过程",
                ],
              }
        }
        onPickPrompt={(prompt) => {
          editDraft(id, (draft) => ({
            ...draft,
            text: draft.text ? draft.text + "\n" + prompt : prompt,
          }));
          input.current?.focus();
        }}
        pythonRunner={pythonRunner}
      />
      <PromptInput threadId={id} inputRef={input} imagesOnly={!!project} model={model} />
      <Sheet open={python.drawerOpen} onOpenChange={python.setDrawerOpen}>
        <SheetContent>
          <SheetTitle className="sr-only">Python 运行详情</SheetTitle>
          <SheetDescription className="sr-only">查看运行状态、输出与解释</SheetDescription>
          <PythonRunDrawer
            target={python.target}
            record={python.selectedRecord}
            running={python.selectedRunning}
            onClose={() => python.setDrawerOpen(false)}
            onRun={python.run}
            onStop={python.stop}
            onClear={python.clear}
          />
        </SheetContent>
      </Sheet>
    </section>
  );
}
