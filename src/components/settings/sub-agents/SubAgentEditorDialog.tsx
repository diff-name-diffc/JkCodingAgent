import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import type { SubAgentConfig, SubAgentToolInfo } from "../../../types";
import { BROWSER_AGENT_ID } from "../../../lib/sub-agent-runtime";
import { SubAgentRuntimeEditor } from "./SubAgentRuntimeEditor";
import { validateSubAgentDraft, type EditorTab } from "./sub-agent-validation";

const TABS: Array<{ key: EditorTab; label: string }> = [
  { key: "basic", label: "基本信息" },
  { key: "tools", label: "工具集配置" },
  { key: "runtime", label: "运行时参数" },
];

interface Props {
  config: SubAgentConfig | null;
  isNew: boolean;
  onSave: (config: SubAgentConfig) => void;
  onClose: () => void;
}

const DEFAULT_CONFIG: SubAgentConfig = {
  agentId: "",
  agentName: "",
  description: "",
  systemPrompt: "",
  userPromptTemplate: "{{task}}",
  allowedTools: [],
  browserUseVision: false,
  modelConfig: { inheritFromParent: true },
  maxIterations: 60,
  maxOutputTokens: 4096,
  temperature: 0.7,
  timeoutSecs: 3600,
  enabled: true,
  createdAt: 0,
  updatedAt: 0,
};

export function SubAgentEditorDialog({ config, isNew, onSave, onClose }: Props) {
  const [draft, setDraft] = useState<SubAgentConfig>(config ?? DEFAULT_CONFIG);
  const [activeTab, setActiveTab] = useState<EditorTab>("basic");
  const [availableTools, setAvailableTools] = useState<SubAgentToolInfo[]>([]);
  const [error, setError] = useState("");
  const isBrowserAgent = draft.agentId === BROWSER_AGENT_ID;

  useEffect(() => {
    if (isBrowserAgent) return;
    invoke<SubAgentToolInfo[]>("sub_agent_list_tools")
      .then(setAvailableTools)
      .catch((e) => console.error("list_tools failed:", e));
  }, [isBrowserAgent]);

  const selectedTools = new Set(draft.allowedTools);

  function toggleTool(name: string) {
    setDraft((d) => ({
      ...d,
      allowedTools: selectedTools.has(name)
        ? d.allowedTools.filter((t) => t !== name)
        : [...d.allowedTools, name],
    }));
  }

  function handleSave() {
    const result = validateSubAgentDraft(draft);
    if (result.error) {
      setError(result.error);
      if (result.focusTab) setActiveTab(result.focusTab);
      return;
    }
    setError("");
    onSave(isBrowserAgent ? { ...draft, allowedTools: [] } : draft);
  }

  const selectedToolList = availableTools.filter((t) => selectedTools.has(t.name));
  const unselectedToolList = availableTools.filter((t) => !selectedTools.has(t.name));

  return (
    <div className="ai-subagent-dialog-overlay">
      <div className="ai-subagent-dialog">
        <div className="ai-subagent-dialog-header">
          <div className="ai-settings-title-stack">
            <span className="ai-subagent-dialog-title">
              {isNew ? "新建子智能体" : "编辑子智能体"}
            </span>
          </div>
          <button type="button" className="ai-settings-close" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="ai-subagent-dialog-tabs">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={activeTab === tab.key ? "ai-aha-tab is-active" : "ai-aha-tab"}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="ai-subagent-dialog-body chat-scroll">
          <div className="flex flex-col gap-4">
            {activeTab === "basic" && (
              <>
                <div className="ai-settings-field-stack">
                  <label className="ai-settings-field-label">Agent ID</label>
                  <input
                    className="ai-settings-input"
                    value={draft.agentId}
                    disabled={!isNew}
                    placeholder="如 browser-agent，仅支持小写字母、数字、短横线和下划线"
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, agentId: e.target.value.toLowerCase() }))
                    }
                  />
                </div>
                <div className="ai-settings-field-stack">
                  <label className="ai-settings-field-label">显示名称</label>
                  <input
                    className="ai-settings-input"
                    value={draft.agentName}
                    placeholder="如 浏览器助手"
                    onChange={(e) => setDraft((d) => ({ ...d, agentName: e.target.value }))}
                  />
                </div>
                <div className="ai-settings-field-stack">
                  <label className="ai-settings-field-label">功能描述</label>
                  <textarea
                    className="ai-settings-textarea ai-subagent-textarea-sm"
                    value={draft.description}
                    placeholder="描述该子智能体的功能和适用场景，会注入主 Agent 的 System Prompt"
                    onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                  />
                </div>
                <div className="ai-settings-field-stack">
                  <label className="ai-settings-field-label">系统指令 (System Prompt)</label>
                  <textarea
                    className="ai-settings-textarea ai-subagent-prompt-textarea"
                    value={draft.systemPrompt}
                    placeholder="定义子智能体的角色、行为边界和输出格式"
                    onChange={(e) => setDraft((d) => ({ ...d, systemPrompt: e.target.value }))}
                  />
                </div>
                <div className="ai-settings-field-stack">
                  <label className="ai-settings-field-label">用户输入模板</label>
                  <input
                    className="ai-settings-input"
                    value={draft.userPromptTemplate}
                    placeholder="支持 {{task}} 占位符"
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, userPromptTemplate: e.target.value }))
                    }
                  />
                  <span className="ai-settings-hint">使用 {`{{task}}`} 作为任务描述占位符</span>
                </div>
              </>
            )}

            {activeTab === "tools" && isBrowserAgent && (
              <div className="ai-settings-field-stack">
                <label className="ai-settings-field-label">browser-use 浏览器引擎</label>
                <p className="ai-settings-hint">
                  网页读取、导航、点击和输入由 browser-use 管理，无需选择通用工具。
                  可在运行时参数中配置模型、最大执行步数与超时时间。
                </p>
              </div>
            )}
            {activeTab === "tools" && !isBrowserAgent && (
              <>
                <div className="ai-settings-field-stack">
                  <label className="ai-settings-field-label">
                    已选工具 ({selectedToolList.length})
                  </label>
                  <div className="ai-subagent-tool-list">
                    {selectedToolList.length === 0 && (
                      <span className="ai-settings-hint">尚未选择任何工具</span>
                    )}
                    {selectedToolList.map((tool) => (
                      <label key={tool.name} className="ai-subagent-tool-row is-selected">
                        <input type="checkbox" checked onChange={() => toggleTool(tool.name)} />
                        <span className="ai-subagent-tool-name">{tool.name}</span>
                        <span className="ai-subagent-tool-description">
                          {tool.description.slice(0, 40)}
                          {tool.description.length > 40 ? "..." : ""}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="ai-settings-field-stack">
                  <label className="ai-settings-field-label">可选工具</label>
                  <div className="ai-subagent-tool-list">
                    {unselectedToolList.map((tool) => (
                      <label key={tool.name} className="ai-subagent-tool-row">
                        <input
                          type="checkbox"
                          checked={false}
                          onChange={() => toggleTool(tool.name)}
                        />
                        <span className="ai-subagent-tool-name">{tool.name}</span>
                        <span className="ai-subagent-tool-description">
                          {tool.description.slice(0, 40)}
                          {tool.description.length > 40 ? "..." : ""}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              </>
            )}

            {activeTab === "runtime" && <SubAgentRuntimeEditor draft={draft} setDraft={setDraft} />}
          </div>
        </div>

        {error && <div className="ai-subagent-dialog-error">{error}</div>}

        <div className="ai-subagent-dialog-footer">
          <button type="button" className="ai-secondary-button" onClick={onClose}>
            取消
          </button>
          <button type="button" className="ai-primary-button" onClick={handleSave}>
            {isNew ? "创建" : "保存"}
          </button>
        </div>
      </div>
    </div>
  );
}
