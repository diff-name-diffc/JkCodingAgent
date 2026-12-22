import type { ThemePreference } from "../lib/theme";

export interface ImageSegment {
  id: string;
  type: "image";
  /** 唯一寻址：chat-image://{imageId}。文件路径是后端 chat_images 索引的
   * 内部细节，不再进入消息载荷。 */
  imageId: string;
  alt?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  source: "user_paste" | "tool_generate" | "file_attach";
  generationPrompt?: string;
}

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

export interface AgentToolInfo {
  name: string;
  description: string;
}

export interface AhaContextConfig {
  chatModelConfigs: DispatcherModelConfig[];
  summaryModelConfigs: DispatcherModelConfig[];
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

/** 「分类文件」面板的工程目录条目（chat_workspace_overview）：逐条校验回报。 */
export interface ChatWorkspaceProjectDir {
  /** 设置中心写入的原始路径串。 */
  raw: string;
  /** 校验通过后的 canonical 绝对路径；失效为 null。 */
  canonical: string | null;
  /** 失效原因（canonical 为 null 时非空）。 */
  error: string | null;
}

/** 「分类文件」面板的目录总览（chat_workspace_overview）。 */
export interface ChatWorkspaceOverview {
  /** 会话临时目录绝对路径（目录可能尚未创建）；未传会话时为 null。 */
  sessionDir: string | null;
  sessionDirExists: boolean;
  projectDirs: ChatWorkspaceProjectDir[];
}

export interface AhaSharedModels {
  visionModelConfigs: DispatcherModelConfig[];
  imageModelConfigs: DispatcherModelConfig[];
  imageEditModelConfigs: DispatcherModelConfig[];
  asrModelConfigs: DispatcherModelConfig[];
  ttsModelConfigs: DispatcherModelConfig[];
  embeddingModelConfigs: DispatcherModelConfig[];
}

export interface SshReviewConfig {
  modelConfig: DispatcherModelConfig;
  systemPrompt: string;
}

/** 模型库分类：按模型调用方式划分，「模型服务」页按此分标签管理。 */
export type ModelCategory = "text" | "vision" | "image" | "imageEdit" | "asr" | "tts" | "embedding";

/**
 * 打开设置弹窗的深链参数：「配置模型」等入口可携带目标分类，落到「模型服务」页
 * 对应标签。无参调用打开默认页。
 */
export interface OpenSettingsOptions {
  providersCategory?: ModelCategory;
}

/** 分类模型库条目：每个条目独立持有 url/apiKey/model 与容量（maxTokens/contextWindow），
 * 供「模型用途」页按分类引用——容量与凭据一样以库条目为唯一权威源。 */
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
  project: AhaContextConfig;
  chat: AhaContextConfig;
  review: SshReviewConfig;
  modelLibrary: ModelLibraryEntry[];
  /** 图片业务工具的用户默认超时；权威源为后端（db/settings.rs 手工同步，越界键归一化时剥离）。 */
  toolTimeouts?: ToolTimeoutSettings;
  /** 外观主题偏好；权威源为后端 aha_get/save_settings_v2。 */
  theme?: ThemePreference;
}

/** 图片业务工具的用户默认超时（秒）：未配置回退业务工具默认（与 db/settings.rs 同步）。 */
export interface ToolTimeoutSettings {
  generateImageSecs?: number;
  editImageSecs?: number;
  fetchImageSecs?: number;
}

export type PythonCodeRunStatus = "running" | "done" | "failed" | "stopped";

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

export interface ProjectSession {
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  isRunning?: boolean;
}

export interface SessionPage<T> {
  items: T[];
  total: number;
  hasMore: boolean;
  nextCursor?: string | null;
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

export interface SessionSearchResult {
  sessionId: string;
  sessionTitle: string;
  sessionKind: "chat" | "project";
  category: string;
  updatedAt: string;
}
