//! 图片业务工具的超时区间常量与生效超时解析。

pub(crate) const IMAGE_TOOL_CALL_TIMEOUT_RANGE: (u64, u64) = (30, 300);
pub(crate) const FETCH_IMAGE_CALL_TIMEOUT_RANGE: (u64, u64) = (10, 300);

pub(crate) const IMAGE_TOOL_TIMEOUT_SECS: u64 = 120;
pub(crate) const FETCH_IMAGE_TIMEOUT_SECS: u64 = 30;
pub(crate) const DEFAULT_TOOL_TIMEOUT_SECS: u64 = 60;

#[derive(Debug, Clone, Default)]
pub(crate) struct ToolTimeoutDefaults {
    pub generate_image_secs: Option<u64>,
    pub edit_image_secs: Option<u64>,
    pub fetch_image_secs: Option<u64>,
}

impl ToolTimeoutDefaults {
    pub(crate) fn for_tool(&self, name: &str) -> Option<u64> {
        match name {
            "generate_image" => self.generate_image_secs,
            "edit_image" => self.edit_image_secs,
            "fetch_image" => self.fetch_image_secs,
            _ => None,
        }
    }
}

impl From<&crate::agent::db::ToolTimeoutSettings> for ToolTimeoutDefaults {
    fn from(settings: &crate::agent::db::ToolTimeoutSettings) -> Self {
        Self {
            generate_image_secs: settings.generate_image_secs.map(u64::from),
            edit_image_secs: settings.edit_image_secs.map(u64::from),
            fetch_image_secs: settings.fetch_image_secs.map(u64::from),
        }
    }
}

pub(crate) fn call_timeout_range(tool_name: &str) -> Option<(u64, u64)> {
    match tool_name {
        "generate_image" | "edit_image" => Some(IMAGE_TOOL_CALL_TIMEOUT_RANGE),
        "fetch_image" => Some(FETCH_IMAGE_CALL_TIMEOUT_RANGE),
        _ => None,
    }
}

pub(crate) fn default_timeout_secs(tool_name: &str) -> u64 {
    match tool_name {
        "generate_image" | "edit_image" => IMAGE_TOOL_TIMEOUT_SECS,
        "fetch_image" => FETCH_IMAGE_TIMEOUT_SECS,
        _ => DEFAULT_TOOL_TIMEOUT_SECS,
    }
}

pub(crate) fn effective_timeout_secs(
    tool_name: &str,
    declared: Option<u64>,
    user_default: Option<u64>,
) -> u64 {
    let base = default_timeout_secs(tool_name);
    let Some((min, max)) = call_timeout_range(tool_name) else {
        return base;
    };
    declared.or(user_default).unwrap_or(base).clamp(min, max)
}
