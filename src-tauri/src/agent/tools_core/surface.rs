//! 按需工具面控制策略（对应内核 `McpServer` 的 `enabled_tools` / `disabled_tools`）。
//!
//! 运行时授权与 `SubmitTurn` 的工具过滤快照共用 `allows` 判定。

use std::collections::BTreeSet;

use super::{business_tool_catalog, ToolDispatcher};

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

/// `explicit_tools` 为空表示默认全量业务工具面；非空时按最小权限仅放行显式工具。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ToolSurfacePolicy {
    pub explicit_tools: BTreeSet<String>,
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
                .filter(|name| ToolDispatcher::shared().spec(name).is_some())
                .cloned(),
        ))
    }

    pub fn all() -> Self {
        Self::default()
    }

    pub fn from_tools(tools: impl IntoIterator<Item = impl Into<String>>) -> Self {
        Self {
            explicit_tools: tools.into_iter().map(Into::into).collect(),
        }
    }

    pub fn allows(&self, tool_name: &str) -> bool {
        self.explicit_tools.is_empty() || self.explicit_tools.contains(tool_name)
    }

    pub fn to_mcp_filter(&self) -> McpTurnToolFilter {
        let mut enabled_tools = Vec::new();
        let mut disabled_tools = Vec::new();
        for spec in business_tool_catalog() {
            if self.allows(spec.name) {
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
