//! MCP 相关 Tauri 命令：全局/项目状态查询、项目服务器启停、全局注册表读写。
//!
//! 项目配置文件只读。用户在工作台切换的启停状态仅存本机。

use tauri::State;

use super::registry::McpRegistry;
use super::{McpConfig, McpScope, McpStatus};
use crate::agent::DispatcherState;

/// 全局状态可复用新鲜快照。项目设置可能从编辑器变更，进入时重新读取。
#[tauri::command]
pub async fn mcp_status(
    state: State<'_, DispatcherState>,
    registry: State<'_, McpRegistry>,
    project_path: Option<String>,
    force_refresh: Option<bool>,
) -> Result<McpStatus, String> {
    let scope = match project_path {
        Some(path) => McpScope::Project(state.validate_project_workspace(&path).await?),
        None => McpScope::Global,
    };
    let snapshot = if scope == McpScope::Global && !force_refresh.unwrap_or(false) {
        registry.ensure_recent(&scope).await?
    } else {
        registry.refresh(&scope).await?
    };
    Ok(snapshot.status)
}

#[tauri::command]
pub async fn mcp_project_set_server_enabled(
    state: State<'_, DispatcherState>,
    registry: State<'_, McpRegistry>,
    project_path: String,
    server_name: String,
    enabled: bool,
) -> Result<McpStatus, String> {
    let root = state.validate_project_workspace(&project_path).await?;
    let scope = McpScope::Project(root.clone());
    let manager = registry.inner().clone();
    tokio::task::spawn_blocking(move || manager.set_project_enabled(&root, &server_name, enabled))
        .await
        .map_err(|error| format!("更新项目 MCP 开关失败：{error}"))??;
    registry
        .refresh(&scope)
        .await
        .map(|snapshot| snapshot.status)
}

/// 读取全局 MCP 注册表（设置中心「MCP 服务器」页数据源）。
#[tauri::command]
pub async fn mcp_global_config_get(state: State<'_, DispatcherState>) -> Result<McpConfig, String> {
    let db = state.db().clone();
    tokio::task::spawn_blocking(move || db.get_global_mcp_config())
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// 整列表保存全局 MCP 注册表；成功后清空全部作用域缓存，下一轮
/// `ensure_recent` 重新按「全局 ∪ 项目」合并。
#[tauri::command]
pub async fn mcp_global_config_save(
    state: State<'_, DispatcherState>,
    registry: State<'_, McpRegistry>,
    config: McpConfig,
) -> Result<McpConfig, String> {
    let db = state.db().clone();
    let saved = tokio::task::spawn_blocking(move || {
        // 表单自动保存不能把输入到一半的命令或 URL 覆盖到正在使用的全局注册表。
        for (name, server) in &config.servers {
            if name.trim().is_empty() {
                return Err("MCP 服务器名称不能为空".to_owned());
            }
            if server.enabled != Some(false) {
                super::registry::resolve::resolve_server_config(None, name, server.clone())?;
            }
        }
        db.save_global_mcp_config(&config)
            .map_err(|e| e.to_string())?;
        db.get_global_mcp_config().map_err(|e| e.to_string())
    })
    .await
    .map_err(|error| error.to_string())??;
    registry.invalidate_all();
    Ok(saved)
}
