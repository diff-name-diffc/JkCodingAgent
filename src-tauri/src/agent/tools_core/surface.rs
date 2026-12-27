//! 按需工具面控制策略（对应内核 `McpServer` 的 `enabled_tools` / `disabled_tools`）。
//!
//! 运行期 `AllowlistHook` 与 `SubmitTurn` 的工具过滤快照共用 `allows` 判定。

use std::collections::BTreeSet;

use super::{business_tool_catalog, BusinessToolSpec, ToolGroup};

/// 与设置页共用的保留值。历史空列表表示默认全量，显式清空不能重新开放工具。
pub(crate) const BUSINESS_TOOLS_OFF: &str = "@business:none";

/// 保存的旧分类和项目可能仍指向改名前的备忘录工具。只映射语义等价的操作。
pub(crate) fn normalize_tool_names(names: &mut [String]) {
    for name in names {
        *name = match name.as_str() {
            "ssh_memo_read" => "ssh_memo_get",
            "ssh_memo_upsert" => "ssh_memo_upsert_section",
            "ssh_memo_delete" => "ssh_memo_remove_section",
            _ => continue,
        }
        .to_owned();
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpTurnToolFilter {
    pub enabled_tools: Vec<String>,
    pub disabled_tools: Vec<String>,
}

/// 允许的业务分组为空且 `explicit_tools` 也为空时表示全量工具面；仅设置
/// `explicit_tools` 时按最小权限只放行这些工具。`disabled_tools` 始终优先。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ToolSurfacePolicy {
    pub enabled_groups: BTreeSet<ToolGroup>,
    pub explicit_tools: BTreeSet<String>,
    pub disabled_tools: BTreeSet<String>,
}

impl ToolSurfacePolicy {
    /// 仅提取仍注册的业务工具，外部 MCP 与历史下线工具不影响业务默认值。
    pub fn for_selection(kind: &str, names: &[String]) -> Option<Self> {
        if !matches!(kind, "chat" | "project") || names.iter().any(|n| n == BUSINESS_TOOLS_OFF) {
            return None;
        }
        Some(Self::from_tools(
            names
                .iter()
                .filter(|name| {
                    business_tool_catalog()
                        .iter()
                        .any(|spec| spec.name == name.as_str())
                })
                .cloned(),
        ))
    }

    pub fn all() -> Self {
        Self::default()
    }

    pub fn from_tools(tools: impl IntoIterator<Item = impl Into<String>>) -> Self {
        Self {
            explicit_tools: tools.into_iter().map(Into::into).collect(),
            ..Self::default()
        }
    }

    pub fn allows(&self, group: ToolGroup, tool_name: &str) -> bool {
        if self.disabled_tools.contains(tool_name) {
            return false;
        }
        if self.explicit_tools.contains(tool_name) {
            return true;
        }
        if self.enabled_groups.is_empty() {
            return self.explicit_tools.is_empty();
        }
        self.enabled_groups.contains(&group)
    }

    pub fn to_mcp_filter(&self, catalog: &[BusinessToolSpec]) -> McpTurnToolFilter {
        let mut enabled_tools = Vec::new();
        let mut disabled_tools = Vec::new();
        for spec in catalog {
            if self.allows(spec.group, spec.name) {
                enabled_tools.push(spec.name.to_string());
            } else {
                disabled_tools.push(spec.name.to_string());
            }
        }
        McpTurnToolFilter {
            enabled_tools,
            disabled_tools,
        }
    }
}
