import { useId } from "react";
import { useAhaSettings } from "../use-aha-settings";
import { Section } from "../Section";
import type { ModelCategory } from "../../../types";
import { PURPOSE_DEFS, type PurposeKind } from "./provider-registry";
import { PurposeSelect } from "./PurposeSelect";
import { Badge } from "../../ui/badge";

const PURPOSE_GROUPS: Array<{
  id: string;
  title: string;
  description: string;
  kinds: PurposeKind[];
}> = [
  {
    id: "shared",
    title: "能力模型",
    description: "视觉、图片、语音、向量等共享能力，供所有智能体按需调用。",
    kinds: ["vision", "image", "imageEdit", "asr", "tts", "embedding"],
  },
  {
    id: "project",
    title: "项目模型",
    description: "项目会话对话模型与 Python 教学解释模型。",
    kinds: ["projectChat", "projectSummary"],
  },
  {
    id: "chat",
    title: "聊天模型",
    description: "普通聊天会话使用的对话与摘要模型。",
    kinds: ["chatChat", "chatSummary"],
  },
  {
    id: "ssh",
    title: "SSH 安全审查",
    description: "SSH 命令执行前的安全门禁所使用的模型。",
    kinds: ["review"],
  },
];

export function PurposesPage({
  onNavigateProviders,
}: {
  onNavigateProviders: (category: ModelCategory) => void;
}) {
  const store = useAhaSettings();
  const idPrefix = useId();

  if (store.loading || !store.settings) {
    return (
      <div className="py-10 text-center text-xs text-muted-foreground" role="status">
        正在加载模型用途…
      </div>
    );
  }

  const jumpTo = (domId: string) => {
    const target = document.getElementById(domId);
    if (!target) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
    target.focus({ preventScroll: true });
  };

  return (
    <div className="space-y-6">
      <p className="text-xs leading-5 text-muted-foreground">
        为每个功能绑定模型库中的条目（按 <code className="font-mono">libraryId</code>{" "}
        引用，模型库更新后自动跟随）。模型在「模型服务」页统一维护。
      </p>

      <nav
        className="flex flex-wrap items-center gap-1 rounded-xl border border-border-subtle bg-muted/40 p-1.5"
        aria-label="模型用途分组导航"
      >
        {PURPOSE_GROUPS.map((group) => (
          <button
            key={group.id}
            type="button"
            className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={() => jumpTo(`${idPrefix}-${group.id}`)}
          >
            {group.title}
          </button>
        ))}
      </nav>

      {PURPOSE_GROUPS.map((group) => (
        <Section
          key={group.id}
          id={`${idPrefix}-${group.id}`}
          title={group.title}
          description={group.description}
          aside={
            <Badge variant="neutral" className="font-normal tabular-nums">
              {group.kinds.length} 项
            </Badge>
          }
        >
          <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-card">
            {group.kinds.map((kind) => {
              const def = PURPOSE_DEFS.find((item) => item.kind === kind)!;
              return (
                <div
                  key={kind}
                  className="grid grid-cols-1 items-center gap-3 p-4 md:grid-cols-[minmax(0,1fr)_minmax(220px,300px)]"
                >
                  <div className="min-w-0 space-y-1">
                    <h4 className="m-0 text-xs font-semibold text-foreground">{def.title}</h4>
                    <p className="text-xs leading-5 text-muted-foreground">{def.description}</p>
                  </div>
                  <PurposeSelect def={def} onNavigateProviders={onNavigateProviders} />
                </div>
              );
            })}
          </div>
        </Section>
      ))}
    </div>
  );
}
