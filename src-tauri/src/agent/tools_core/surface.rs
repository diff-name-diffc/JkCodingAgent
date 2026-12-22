//! `SubmitTurn` 按需工具面控制策略（对齐 `tnbs.agent.v1.McpServer` 的 `enabled_tools` / `disabled_tools`）。
//!
//! 让调用方在发起回合时按业务分组 + 细粒度工具名精确控制暴露给内核的 MCP 工具面，
//! 同时确保运行期调度器（`AllowlistHook`）与 `list_tools` 清单使用同一权威判定口径。

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use super::ToolGroup;

/// `SubmitTurn` 时注入给 `tnbs.agent.v1.McpServer` 的工具过滤快照。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTurnToolFilter {
    /// 对应 proto `McpServer.enabled_tools`（空表示不限白名单，仅按 `disabled_tools` 排除）。
    pub enabled_tools: Vec<String>,
    /// 对应 proto `McpServer.disabled_tools`。
    pub disabled_tools: Vec<String>,
}

/// 按需工具面策略：按业务分组启用，并支持显式追加/禁用单个工具。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolSurfacePolicy {
    /// 允许的业务分组集合；为空时表示**全部业务分组**（除非同时设置了 `explicit_tools`）。
    #[serde(default)]
    pub enabled_groups: BTreeSet<ToolGroup>,
    /// 额外显式允许的工具名（跨分组按需点选）。
    #[serde(default)]
    pub explicit_tools: BTreeSet<String>,
    /// 显式禁用的工具名（优先级最高，覆盖分组与显式允许）。
    #[serde(default)]
    pub disabled_tools: BTreeSet<String>,
}

impl ToolSurfacePolicy {
    /// 全量业务工具面（所有分组均启用）。
    pub fn all() -> Self {
        Self::default()
    }

    /// 仅启用指定业务分组。
    pub fn from_groups(groups: impl IntoIterator<Item = ToolGroup>) -> Self {
        Self {
            enabled_groups: groups.into_iter().collect(),
            explicit_tools: BTreeSet::new(),
            disabled_tools: BTreeSet::new(),
        }
    }

    /// 仅启用指定工具名集合（精准最小权限工具面）。
    pub fn from_tools(tools: impl IntoIterator<Item = impl Into<String>>) -> Self {
        Self {
            enabled_groups: BTreeSet::new(),
            explicit_tools: tools.into_iter().map(Into::into).collect(),
            disabled_tools: BTreeSet::new(),
        }
    }

    /// 追加单个禁用工具（fail-closed：禁用始终优先）。
    pub fn disable(mut self, tool_name: impl Into<String>) -> Self {
        self.disabled_tools.insert(tool_name.into());
        self
    }

    /// 追加单个允许工具。
    pub fn allow(mut self, tool_name: impl Into<String>) -> Self {
        self.explicit_tools.insert(tool_name.into());
        self
    }

    /// 判定某工具（及其所属分组）是否处于当前回合工具面内。
    pub fn allows(&self, group: ToolGroup, tool_name: &str) -> bool {
        if self.disabled_tools.contains(tool_name) {
            return false;
        }
        if self.explicit_tools.contains(tool_name) {
            return true;
        }
        if self.enabled_groups.is_empty() {
            // 仅设置了 explicit_tools 而未选任何 group → 按最小权限只放行 explicit_tools。
            return self.explicit_tools.is_empty();
        }
        self.enabled_groups.contains(&group)
    }

    /// 计算面向 `SubmitTurn` 的 `McpTurnToolFilter`（`enabled_tools` / `disabled_tools`）。
    pub fn to_mcp_filter(&self, catalog: &[(ToolGroup, &'static str)]) -> McpTurnToolFilter {
        let mut enabled_tools = Vec::new();
        let mut disabled_tools = Vec::new();
        for &(group, name) in catalog {
            if self.allows(group, name) {
                enabled_tools.push(name.to_string());
            } else {
                disabled_tools.push(name.to_string());
            }
        }
        McpTurnToolFilter {
            enabled_tools,
            disabled_tools,
        }
    }
}
