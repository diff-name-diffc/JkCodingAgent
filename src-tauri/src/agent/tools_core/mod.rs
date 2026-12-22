//! 内置业务工具核心层：以本地 HTTP MCP 服务形式暴露给 `tnbs-agent` 内核。
//!
//! 设计要点：
//! - **按业务分组（`ToolGroup`）**：`Ssh` / `SshTerm` / `LogSnapshot` / `Media` / `Browser`
//! - **统一调度（`ToolDispatcher`）+ Hook 管线（`ToolHook`）**：Allowlist / PathSandbox / SshSecurityReview / AuditLog
//! - **按需工具面（`ToolSurfacePolicy`）**：与 `SubmitTurn` 的 `McpServer.{enabled_tools, disabled_tools}` 同源
//! - **明确下线内核已具备的能力**：不包含本地 shell / 代码执行 / 本地文件读写 / PTC 工具

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;

use crate::agent::db::DispatcherDb;
use crate::agent::log_snapshot::LogSnapshotManager;
use crate::agent::review_gate::ToolReviewContext;
use crate::agent::tool_error::ToolError;
use crate::agent::tool_policy::ToolTimeoutDefaults;
use crate::ssh_tool::term::TermSessionRegistry;
use crate::ssh_tool::SshSessionManager;

pub mod dispatcher;
pub(crate) mod file_url;
pub mod groups;
pub mod hooks;
pub(crate) mod image_api;
pub(crate) mod image_fetch;
pub(crate) mod log_discover;
pub(crate) mod log_schemas;
pub mod surface;
pub(crate) mod sync_tool;

#[cfg(test)]
mod tests;

pub use dispatcher::ToolDispatcher;
pub use hooks::ToolHook;
pub use surface::{McpTurnToolFilter, ToolSurfacePolicy};

/// 业务工具分组（与内核已有能力严格隔离）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolGroup {
    /// SSH 远程命令、目录同步、tmux 安装与运维备忘录。
    Ssh,
    /// SSH 持久化交互终端（tmux 优先 / avt 兜底）。
    SshTerm,
    /// 远程/本地日志快照、FTS5 索引与分页精读。
    LogSnapshot,
    /// 多媒体生成、编辑与拉取。
    Media,
    /// 浏览器 URL 规范化与本地授权路径校验。
    Browser,
}

impl ToolGroup {
    pub const ALL: &'static [ToolGroup] = &[
        ToolGroup::Ssh,
        ToolGroup::SshTerm,
        ToolGroup::LogSnapshot,
        ToolGroup::Media,
        ToolGroup::Browser,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            ToolGroup::Ssh => "ssh",
            ToolGroup::SshTerm => "ssh_term",
            ToolGroup::LogSnapshot => "log_snapshot",
            ToolGroup::Media => "media",
            ToolGroup::Browser => "browser",
        }
    }
}

/// 业务工具运行时依赖集合（由宿主或 MCP Server 注入）。
#[derive(Clone)]
pub struct BusinessToolDeps {
    pub(crate) workspace_id: String,
    pub(crate) session_root: PathBuf,
    pub(crate) extra_allowed_dirs: Vec<PathBuf>,
    pub(crate) db: DispatcherDb,
    pub(crate) ssh_manager: SshSessionManager,
    pub(crate) log_snapshots: LogSnapshotManager,
    pub(crate) term_registry: TermSessionRegistry,
    pub(crate) review_context: ToolReviewContext,
    pub(crate) tool_timeouts: ToolTimeoutDefaults,
    pub(crate) app_handle: Option<tauri::AppHandle>,
}

/// 随工具结果一并返回的图片附件（Base64），供内核落为会话附件并支持视觉输入。
#[derive(Debug, Clone)]
pub struct ToolOutputImage {
    pub base64_data: String,
    pub mime_type: String,
}

/// 单条业务工具元数据（供 MCP `list_tools` 与设置中心目录共用）。
#[derive(Debug, Clone)]
pub struct BusinessToolSpec {
    pub name: &'static str,
    pub group: ToolGroup,
    pub description: &'static str,
    pub input_schema: Value,
}

/// 统一工具输出（可扩展图片/附件块以对接 MCP `MediaAttachment`）。
#[derive(Debug, Clone)]
pub struct ToolOutput {
    pub text: String,
    pub images: Vec<ToolOutputImage>,
}

impl ToolOutput {
    pub fn text(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            images: Vec::new(),
        }
    }

    pub fn json_pretty<T: Serialize>(value: &T) -> Result<Self, ToolError> {
        let text = serde_json::to_string_pretty(value)
            .map_err(|e| ToolError::new(format!("错误：序列化工具输出失败：{e}")))?;
        Ok(Self {
            text,
            images: Vec::new(),
        })
    }

    pub fn with_image(mut self, base64_data: String, mime_type: impl Into<String>) -> Self {
        self.images.push(ToolOutputImage {
            base64_data,
            mime_type: mime_type.into(),
        });
        self
    }
}

/// 枚举全量已注册的业务工具及其分组与 JSON Schema。
pub fn business_tool_catalog() -> Vec<BusinessToolSpec> {
    ToolDispatcher::with_default_groups(ToolSurfacePolicy::all()).all_specs()
}
