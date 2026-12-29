export interface DispatcherModelConfig {
  url: string;
  apiKey: string;
  model: string;
  active: boolean;
  /** 模型条目引用：非空时后端保存剥离 url/apiKey/model/容量（仅保留 libraryId），读取时按服务商+条目回填。 */
  libraryId?: string;
  /** 输出预算与上下文窗口：与凭据同规则由引用库条目运行期回填（保存剥离）。
   * maxTokens 缺省时后端请求省略 max_tokens，由服务端默认预算接管。 */
  maxTokens?: number;
  contextWindow?: number;
}

export type AgentContext = "project" | "chat";

export type AgentToolGroup = "ssh" | "ssh_term" | "log_snapshot" | "media" | "browser";
export interface AgentToolInfo {
  group: AgentToolGroup;
  name: string;
  description: string;
  timeout?: { min: number; max: number; defaultSecs: number };
}

interface AhaContextConfig {
  chatModelConfigs: DispatcherModelConfig[];
  allowedTools: string[];
}

export interface ChatCategoryAgentConfig {
  categoryId: string;
  categoryName: string;
  allowedTools: string[];
  systemPrompt: string;
  createdAt: string;
  updatedAt: string;
}

interface AhaSharedModels {
  visionModelConfigs: DispatcherModelConfig[];
  imageModelConfigs: DispatcherModelConfig[];
  imageEditModelConfigs: DispatcherModelConfig[];
}

/** 模型库分类：按模型调用方式划分。 */
export type ModelCategory = "text" | "vision" | "image" | "imageEdit";

/** 模型服务商：一组模型共享 API 地址与凭据。 */
export interface ModelProvider {
  id: string;
  name: string;
  url: string;
  apiKey: string;
  /** 停用后其下所有模型均不可用于用途与会话。 */
  enabled: boolean;
}

/** 用途引用的模型条目：凭据来自所属服务商，模型名与容量保存在条目上。 */
export interface ModelLibraryEntry {
  id: string;
  providerId: string;
  category: ModelCategory;
  model: string;
  /** 显示名，空则用 model。 */
  alias?: string;
  /** 停用后不出现在用途与聊天模型下拉的选项中。 */
  enabled: boolean;
  /** 输出预算（请求体 max_tokens）。留空则请求省略该字段，由服务端默认预算接管。 */
  maxTokens?: number;
  /** 上下文窗口容量（tokens）：传给内核 `context_window_tokens`；留空由内核使用模型默认窗口。 */
  contextWindow?: number;
  /** 旧配置兼容字段：读取时后端会迁移到 modelProviders 并清空，前端不再写入。 */
  url?: string;
  apiKey?: string;
}

export interface AhaSettingsV2 {
  shared: AhaSharedModels;
  project: AhaContextConfig & { summaryModelConfigs: DispatcherModelConfig[] };
  chat: AhaContextConfig;
  modelProviders: ModelProvider[];
  modelLibrary: ModelLibraryEntry[];
  /** 图片业务工具的用户默认超时；权威源为后端（db/settings.rs 手工同步，越界键归一化时剥离）。 */
  toolTimeouts?: ToolTimeoutSettings;
}

/** 图片业务工具的用户默认超时（秒）：未配置回退业务工具默认（与 db/settings.rs 同步）。 */
export interface ToolTimeoutSettings {
  generateImageSecs?: number;
  editImageSecs?: number;
  fetchImageSecs?: number;
}

type PythonCodeRunStatus = "running" | "done" | "failed" | "stopped";

export interface PythonCodeRunRecord {
  runId: string;
  workspaceId: string;
  messageId: string;
  codeBlockIndex: number;
  codeHash: string;
  code: string;
  status: PythonCodeRunStatus | string;
  stdout: string;
  stderr: string;
  explanationMarkdown: string;
  errorReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PythonRunEvent {
  event: "started" | "output" | "final" | "failed" | "stopped" | string;
  runId: string;
  workspaceId: string;
  messageId: string;
  codeBlockIndex: number;
  data: {
    record?: PythonCodeRunRecord;
    stdout?: string;
    stderr?: string;
    error?: string;
    message?: string;
  };
}

export interface PythonCodeRunTarget {
  messageId: string;
  codeBlockIndex: number;
  code: string;
  codeHash: string;
}

export interface PythonRunnerBinding {
  records: Record<string, PythonCodeRunRecord>;
  onRun?: (target: PythonCodeRunTarget) => void;
  onInspect?: (target: PythonCodeRunTarget) => void;
}

export interface ChatSession {
  id: string;
  title: string;
  category: string;
  createdAt: string;
  updatedAt: string;
  isRunning?: boolean;
}

export interface ChatCategory {
  id: string;
  name: string;
  icon: string;
  color: string;
  sortOrder: number;
  sessionCount: number;
  createdAt: string;
  updatedAt: string;
}
