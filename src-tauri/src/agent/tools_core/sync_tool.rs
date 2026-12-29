//! `sync_directory` 执行。

use serde_json::Value;

use crate::agent::tool_error::ToolError;
use crate::agent::tools_core::{BusinessToolDeps, ToolOutput};
use crate::ssh_tool::sync::{SyncDirectory, SyncResult};

pub(crate) async fn run(
    deps: &BusinessToolDeps,
    args: Value,
    cancel: Option<tokio::sync::watch::Receiver<bool>>,
) -> Result<ToolOutput, ToolError> {
    let request: SyncDirectory = serde_json::from_value(args)
        .map_err(|e| ToolError::new(format!("错误：sync_directory 参数无效：{e}")))?;
    request
        .validate()
        .map_err(|e| ToolError::new(format!("错误：{e}")))?;

    let source = std::path::PathBuf::from(&request.source);
    let server = deps
        .ssh_manager
        .server_config_async(request.ssh_profile.clone())
        .await
        .map_err(|e| ToolError::new(format!("错误：{e}")))?;

    let result: SyncResult = deps
        .ssh_manager
        .sync_directory(server, request, source, cancel)
        .await
        .map_err(|error| ToolError::new(format!("错误：{error}")))?;
    ToolOutput::json_pretty(&result)
}
