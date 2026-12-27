export interface DispatcherModelConfig {
  url: string;
  apiKey: string;
  model: string;
  active: boolean;
  /** 模型库条目引用：非空时后端保存剥离 url/apiKey/model、读取时从库回填。 */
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
  /** 当前普通聊天分类共享的工程/成果目录；会话临时目录仍独立。 */
  projectDirectories: string[];
  createdAt: string;
  updatedAt: string;
}

interface AhaSharedModels {
  visionModelConfigs: DispatcherModelConfig[];
  imageModelConfigs: DispatcherModelConfig[];
  imageEditModelConfigs: DispatcherModelConfig[];
}

/** 模型库分类：按模型调用方式划分，「模型服务」页按此分标签管理。 */
export type ModelCategory = "text" | "vision" | "image" | "imageEdit";

/** 用途引用模型库条目。凭据与容量仅在条目中保存。 */
export interface ModelLibraryEntry {
  id: string;
  category: ModelCategory;
  url: string;
  apiKey: string;
  model: string;
  /** 显示名，空则用 model。 */
  alias?: string;
  /** 停用后不出现在用途下拉的选项中。 */
  enabled: boolean;
  /** 输出预算（请求体 max_tokens）。留空则请求省略该字段，由服务端默认预算接管。 */
  maxTokens?: number;
  /** 上下文窗口容量（tokens）：传给内核 `context_window_tokens`；留空由内核使用模型默认窗口。 */
  contextWindow?: number;
}

export interface AhaSettingsV2 {
  shared: AhaSharedModels;
  project: AhaContextConfig & { summaryModelConfigs: DispatcherModelConfig[] };
  chat: AhaContextConfig;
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
  installedPackagesJson: string;
  toolEventsJson: string;
  explanationMarkdown: string;
  errorReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PythonRunToolEvent {
  kind: string;
  name: string;
  detail: string;
  createdAt: string;
}

export interface PythonRunEvent {
  event:
    "started" | "output" | "toolStarted" | "toolFinished" | "final" | "failed" | "stopped" | string;
  runId: string;
  workspaceId: string;
  messageId: string;
  codeBlockIndex: number;
  data: {
    record?: PythonCodeRunRecord;
    stdout?: string;
    stderr?: string;
    name?: string;
    result?: string;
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
