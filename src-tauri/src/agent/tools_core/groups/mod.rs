//! 业务工具分组注册入口。
//!
//! 明确排除内核（`tnbs-agent`）已原生具备的能力（本地 shell/代码执行、本地文件读写/补丁、PTC）。

pub(super) mod browser;
mod log;
mod media;
mod ssh;
mod ssh_term;

use super::dispatcher::ToolDispatcher;

pub(super) fn register_all_groups(dispatcher: &mut ToolDispatcher) {
    ssh::register(dispatcher);
    ssh_term::register(dispatcher);
    log::register(dispatcher);
    media::register(dispatcher);
    browser::register(dispatcher);
}
