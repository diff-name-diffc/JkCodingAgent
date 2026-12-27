use super::*;
use crate::agent::tool_policy::{TimeoutPolicy, FETCH_TIMEOUT, IMAGE_TIMEOUT};
use crate::agent::tools_core::{business_tool_catalog, ToolGroup};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolInfo {
    name: &'static str,
    group: ToolGroup,
    description: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    timeout: Option<TimeoutPolicy>,
}

#[tauri::command]
pub async fn aha_get_settings_v2(
    state: tauri::State<'_, DispatcherState>,
) -> Result<AhaSettingsV2, String> {
    let db = state.db().clone();
    run_dispatcher_db("读取设置", move || db.get_settings_v2()).await
}

#[tauri::command]
pub async fn aha_save_settings_v2(
    state: tauri::State<'_, DispatcherState>,
    settings: AhaSettingsV2,
) -> Result<AhaSettingsV2, String> {
    let db = state.db().clone();
    run_dispatcher_db("保存设置", move || db.save_settings_v2(&settings)).await
}

/// 聊天和项目使用同一目录。是否启用由分类或项目的工具选择决定。
#[tauri::command]
pub fn aha_list_agent_tools() -> Vec<ToolInfo> {
    business_tool_catalog()
        .map(|spec| ToolInfo {
            name: spec.name,
            group: spec.group,
            description: spec.description,
            timeout: match spec.name {
                "generate_image" | "edit_image" => Some(IMAGE_TIMEOUT),
                "fetch_image" => Some(FETCH_TIMEOUT),
                _ => None,
            },
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn configurable_timeouts_match_the_tool_schemas() {
        let tools = aha_list_agent_tools();
        let mut count = 0;
        for (info, spec) in tools.iter().zip(business_tool_catalog()) {
            if let Some(policy) = info.timeout {
                assert_eq!(
                    policy.schema(),
                    spec.input_schema["properties"]["timeout_secs"]
                );
                count += 1;
            }
        }
        assert_eq!(count, 3);
    }
}
