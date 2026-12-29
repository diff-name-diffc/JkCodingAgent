//! 业务工具宿主侧超时预算的单一来源。
//!
//! 三层预算严格由内向外递增，保证内层先返回带上下文的结果，外层只做兜底：
//! 1. 工具内部执行预算（如 `ssh_exec` 的 `timeout_secs` drain 预算 + `execute` 总预算）；
//! 2. 本模块计算的 `ToolDispatcher` 单次调用预算 + 取消宽限期；
//! 3. 内核侧内置业务 MCP `jk-tools` 的 `tool_timeout_ms`（`BUILTIN_BUSINESS_MCP_TOOL_TIMEOUT_MS`）。

use std::time::Duration;

use serde_json::Value;

use crate::agent::tool_policy::{FETCH_TIMEOUT, IMAGE_TIMEOUT};
use crate::shared::path::u64_arg;
use crate::ssh_tool::{
    MAX_COMMAND_TIMEOUT_SECS, SSH_EXECUTE_CANCEL_GRACE_SECS, SSH_EXECUTE_OVERHEAD_SECS,
};

/// 内核侧内置业务 MCP（`jk-tools`）单次工具请求超时（毫秒，15 分钟）。
/// 替代原先 3600s 的盲等窗口；宿主调度预算上限约 840s，永远先于内核超时收口。
pub const BUILTIN_BUSINESS_MCP_TOOL_TIMEOUT_MS: u64 = 900_000;

/// 调度器预算触发取消后，留给工具处理器清理 / 关闭通道的宽限期（秒）。
pub const DISPATCH_CANCEL_GRACE_SECS: u64 = 8;

/// `ssh_exec` 宿主调度预算相对内部 `execute` 预算 + 取消宽限的额外余量（秒）。
const SSH_DISPATCH_EXTRA_MARGIN_SECS: u64 = 22;
/// 通用默认预算（秒）：覆盖图片 API 上限 300s 及终端/浏览器的单次操作预算，再留 60s 余量。
const DEFAULT_TOOL_BUDGET_SECS: u64 = 360;
/// `sync_directory` 预算：rsync 自身超时上限 300s + 建连校验上限 300s + 启动余量。
const SYNC_DIRECTORY_BUDGET_SECS: u64 = 700;
/// `ssh_log_discover` 预算：逐文件远端 stat + docker 探测可能顺序执行多条命令。
const SSH_LOG_DISCOVER_BUDGET_SECS: u64 = 840;

pub(crate) fn for_tool_call(tool_name: &str, args: &Value) -> Duration {
    match tool_name {
        "ssh_exec" => {
            let timeout = u64_arg(args, "timeout_secs")
                .unwrap_or(MAX_COMMAND_TIMEOUT_SECS)
                .clamp(1, MAX_COMMAND_TIMEOUT_SECS);
            let secs = timeout
                + SSH_EXECUTE_OVERHEAD_SECS
                + SSH_EXECUTE_CANCEL_GRACE_SECS
                + SSH_DISPATCH_EXTRA_MARGIN_SECS;
            Duration::from_secs(secs)
        }
        "ssh_tmux_install" => {
            // 内部两次 execute：preflight（timeout 30s）+ 安装命令（timeout_secs）。
            // 内层墙钟上限 = (30 + 200 + 8) + (timeout + 200 + 8) = timeout + 446s。
            let timeout = u64_arg(args, "timeout_secs").unwrap_or(300).clamp(1, 300);
            Duration::from_secs(timeout + 490)
        }
        "sync_directory" => Duration::from_secs(SYNC_DIRECTORY_BUDGET_SECS),
        "ssh_log_discover" => Duration::from_secs(SSH_LOG_DISCOVER_BUDGET_SECS),
        "generate_image" | "edit_image" | "fetch_image" => {
            Duration::from_secs(IMAGE_TIMEOUT.max.max(FETCH_TIMEOUT.max).saturating_add(60))
        }
        _ => Duration::from_secs(DEFAULT_TOOL_BUDGET_SECS),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tools_core::{ToolDispatcher, ToolSurfacePolicy};
    use serde_json::json;

    fn max_args_for(name: &str) -> Value {
        match name {
            "ssh_exec" | "ssh_tmux_install" | "ssh_log_discover" | "generate_image"
            | "edit_image" | "fetch_image" => json!({ "timeout_secs": 100_000 }),
            _ => json!({}),
        }
    }

    #[test]
    fn every_registered_tool_budget_stays_below_kernel_mcp_timeout() {
        let dispatcher = ToolDispatcher::with_default_groups(ToolSurfacePolicy::all());
        let grace = Duration::from_secs(DISPATCH_CANCEL_GRACE_SECS);
        let kernel_budget = Duration::from_millis(BUILTIN_BUSINESS_MCP_TOOL_TIMEOUT_MS);
        let mut max_seen = Duration::ZERO;
        for spec in dispatcher.visible_specs() {
            let budget = for_tool_call(spec.name, &max_args_for(spec.name)) + grace;
            assert!(
                budget < kernel_budget,
                "{} 宿主预算 {:?} + 宽限 {:?} 必须小于内核 MCP 超时 {:?}",
                spec.name,
                budget,
                grace,
                kernel_budget
            );
            max_seen = max_seen.max(budget);
        }
        assert!(max_seen >= Duration::from_secs(700));
    }

    #[test]
    fn ssh_exec_inner_budget_and_grace_finish_before_dispatcher_backstop() {
        for declared in [
            None,
            Some(1),
            Some(30),
            Some(60),
            Some(300),
            Some(600),
            Some(9999),
        ] {
            let resolved = declared
                .unwrap_or(MAX_COMMAND_TIMEOUT_SECS)
                .clamp(1, MAX_COMMAND_TIMEOUT_SECS);
            let inner_wall = Duration::from_secs(resolved + SSH_EXECUTE_OVERHEAD_SECS)
                + Duration::from_secs(SSH_EXECUTE_CANCEL_GRACE_SECS);
            let dispatch_budget = for_tool_call("ssh_exec", &json!({ "timeout_secs": declared }));
            assert!(
                inner_wall < dispatch_budget,
                "declared={declared:?}: inner={inner_wall:?} must be < dispatch={dispatch_budget:?}"
            );
        }
        // timeout_secs 省略时内层用服务器默认值（<=600s），仍小于调度器兜底预算。
        let inner_max_wall = Duration::from_secs(
            MAX_COMMAND_TIMEOUT_SECS + SSH_EXECUTE_OVERHEAD_SECS + SSH_EXECUTE_CANCEL_GRACE_SECS,
        );
        assert!(inner_max_wall < for_tool_call("ssh_exec", &json!({})));
    }
}
