import { useAhaSettings } from "../use-aha-settings";
import { Section } from "../Section";
import type { ModelCategory } from "../../../types";
import { PURPOSE_DEFS, type PurposeKind } from "./provider-registry";
import { PurposeSelect } from "./PurposeSelect";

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
    title: "项目智能体",
    description: "项目会话对话模型与 Python 教学解释模型。",
    kinds: ["projectChat", "projectSummary"],
  },
  {
    id: "chat",
    title: "聊天智能体",
    description: "聊天会话使用的对话与摘要模型。",
    kinds: ["chatChat", "chatSummary"],
  },
  {
    id: "ssh",
    title: "SSH 安全审查",
    description: "SSH 命令执行前的安全门禁所使用的模型。",
    kinds: ["review"],
  },
];

/**
 * 「模型用途」页：每个用途一个下拉，选项来自「模型服务」页对应分类的模型库条目。
 * 页内分区 + 顶部锚点导航；切换即自动保存。
 */
export function PurposesPage({
  onNavigateProviders,
}: {
  onNavigateProviders: (category: ModelCategory) => void;
}) {
  const store = useAhaSettings();

  if (store.loading || !store.settings) {
    return <div className="ai-settings-empty">加载中...</div>;
  }

  return (
    <div className="ai-set-page">
      {/* 标题由设置外壳头部统一承担（UI-21 去重复标题），此处仅保留描述。 */}
      <p className="ai-set-page-description">
        为每个功能选择要使用的模型。模型在「模型服务」页按分类统一维护。
      </p>

      <nav className="ai-set-anchor-nav" aria-label="页内导航">
        {PURPOSE_GROUPS.map((group) => (
          <a key={group.id} className="ai-set-anchor" href={`#purpose-group-${group.id}`}>
            {group.title}
          </a>
        ))}
      </nav>

      {PURPOSE_GROUPS.map((group) => (
        <Section
          key={group.id}
          id={`purpose-group-${group.id}`}
          title={group.title}
          description={group.description}
          aside={<span className="ai-set-section-count">{group.kinds.length} 项</span>}
        >
          <div className="ai-set-purpose-list">
            {group.kinds.map((kind) => {
              const def = PURPOSE_DEFS.find((item) => item.kind === kind)!;
              return (
                <div key={kind} className="ai-set-purpose-row">
                  <div className="ai-set-purpose-meta">
                    <span className="ai-set-purpose-title">{def.title}</span>
                    <span className="ai-set-purpose-description">{def.description}</span>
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
