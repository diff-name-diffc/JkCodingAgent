use serde::{Deserialize, Serialize};

use super::*;
use crate::agent::db::AgentContext;
use crate::agent::tools_core::{business_tool_catalog, ToolGroup};

/// 工具目录条目（供设置中心展示可按需启停的业务工具）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolInfo {
    pub name: String,
    pub group: ToolGroup,
    pub description: String,
}

#[tauri::command]
pub async fn aha_get_settings_v2(
    state: tauri::State<'_, DispatcherState>,
) -> Result<AhaSettingsV2, String> {
    state
        .db()
        .get_settings_v2()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn aha_save_settings_v2(
    state: tauri::State<'_, DispatcherState>,
    settings: AhaSettingsV2,
) -> Result<AhaSettingsV2, String> {
    state
        .db()
        .save_settings_v2(&settings)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn aha_list_agent_tools(context: String) -> Result<Vec<ToolInfo>, String> {
    let _ctx = AgentContext::from_wire(&context).map_err(|e| e.to_string())?;
    Ok(business_tool_catalog()
        .iter()
        .map(|spec| ToolInfo {
            name: spec.name.to_string(),
            group: spec.group,
            description: spec.description.to_string(),
        })
        .collect())
}
