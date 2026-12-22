use serde::{Deserialize, Serialize};

/// 单条命令的默认硬超时。取 120：静默不再提前中止后，慢计数/备份/安装
/// 全靠这个预算兜底；短命令仍由退出码即时结束，不必为它调小。
pub(super) const DEFAULT_TIMEOUT_SECS: u64 = 120;
pub(super) const DEFAULT_MAX_OUTPUT_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SshToolsConfig {
    #[serde(default)]
    pub servers: Vec<SshServerConfig>,
}

/// SSH 认证方式：密码或私钥文件。
/// 持久化行由应用全量序列化写入、恒携带该字段；`#[serde(default)]` 仅作
/// 反序列化容错（防御手工改库），默认密码认证。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum SshAuthMethod {
    #[default]
    Password,
    Key,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshServerConfig {
    pub id: String,
    /// 显示名称（支持中文等任意字符），仅用于界面与智能体展示；留空时回退为 id。
    /// id 保持机器标识（小写字母/数字/-/_），不再由用户直接编辑。
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_enabled")]
    pub enabled: bool,
    pub host: String,
    #[serde(default = "default_ssh_port")]
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub auth_method: SshAuthMethod,
    /// 私钥文件路径，支持 `~` 展开；仅 auth_method == Key 时生效。
    #[serde(default)]
    pub private_key_path: String,
    /// 私钥口令（加密私钥时需要，明文存储于配置文件，与 password 同等敏感）。
    #[serde(default)]
    pub private_key_passphrase: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub tags: Vec<String>,
    /// 执行命令前是否经过安全审查 AI 评估（默认开启）。
    #[serde(default = "default_review_enabled")]
    pub review_enabled: bool,
    #[serde(default = "default_timeout_secs")]
    pub default_timeout_secs: u64,
    #[serde(default = "default_max_output_bytes")]
    pub max_output_bytes: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshServerSummary {
    pub id: String,
    pub name: String,
    /// 主机地址（IP 或域名），供智能体在用户以 IP 指代服务器时定位。
    pub host: String,
    pub description: String,
    pub tags: Vec<String>,
    /// 运维备忘录字符数（无备忘录为 0），供智能体判断哪些服务器已有积累。
    pub memo_chars: usize,
}

/// 运维备忘录内容载荷（设置页读写命令的返回结构）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshMemoPayload {
    /// 备忘录原文（Markdown；空字符串表示尚无备忘录）。
    pub content: String,
    /// 最近修改时间（RFC3339）；尚无备忘录时为 null。
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshExecResult {
    pub cancelled: bool,
    pub external_state_unknown: bool,
    pub server_id: String,
    pub session_id: String,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: u128,
    pub truncated: bool,
    pub interactive_blocked: bool,
    /// 是否以 sudo 提权执行（审计与前端展示用）。
    #[serde(default)]
    pub elevated: bool,
    /// 终止瞬间尾部命中的交互提示符类别（None = 输出没有停在提示符上）。
    /// 只读诊断：区分「因提示符中止」与「硬超时/信号终止，但尾部其实像提示符」。
    #[serde(default)]
    pub prompt_hint: Option<String>,
}

#[derive(Debug)]
pub(crate) struct SshStreamResult {
    pub execution: SshExecResult,
    pub bytes_written: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SshAuditLog {
    #[serde(default)]
    pub records: Vec<SshAuditRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshAuditReview {
    /// 审查是否通过
    pub allowed: bool,
    /// 审查原因（拒绝时为拦截理由，通过时通常为空）
    #[serde(default)]
    pub reason: String,
    /// AI 审查未自动放行、经用户弹窗确认后放行（结构化标记：区别于审查直接
    /// 通过，按 allowed 统计拦截事件时可据此识别「曾被拦截」的事实）
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub user_approved: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshAuditRecord {
    pub created_at: String,
    pub workspace_path: String,
    pub workspace_id: String,
    pub session_title: String,
    pub server_id: String,
    pub session_id: String,
    pub command: String,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: Option<u128>,
    pub truncated: bool,
    #[serde(default)]
    pub interactive_blocked: bool,
    /// 终止时尾部命中的提示符类别（只读诊断；None 表示没有）。
    #[serde(default)]
    pub prompt_hint: Option<String>,
    /// 是否以 sudo 提权执行（拦截记录为 false）。
    #[serde(default)]
    pub elevated: bool,
    pub error: Option<String>,
    /// 命令执行前的安全审查结论；None 表示未审查（未配置审查 AI 或服务器关闭审查）。
    #[serde(default)]
    pub review: Option<SshAuditReview>,
}

fn default_enabled() -> bool {
    true
}

fn default_review_enabled() -> bool {
    true
}

fn default_ssh_port() -> u16 {
    22
}

fn default_timeout_secs() -> u64 {
    DEFAULT_TIMEOUT_SECS
}

fn default_max_output_bytes() -> usize {
    DEFAULT_MAX_OUTPUT_BYTES
}
