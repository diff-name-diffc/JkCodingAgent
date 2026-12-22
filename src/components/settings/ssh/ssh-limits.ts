/// SSH 单条命令超时的前端口径，与后端常量成对维护：
/// - 默认值镜像 `src-tauri/src/ssh_tool/types.rs::DEFAULT_TIMEOUT_SECS`
/// - 上限镜像 `src-tauri/src/ssh_tool/validation.rs::MAX_TIMEOUT_SECS`
///   （工具 schema 的 `maximum` 由 `ssh_tool::MAX_COMMAND_TIMEOUT_SECS` 注入）
/// 改这里必须同步改上面两处 Rust 常量，否则会出现「设置页允许但 schema 拒绝」
/// 或「schema 允许但后端夹紧」的口径漂移。
export const SSH_DEFAULT_COMMAND_TIMEOUT_SECS = 120;
export const SSH_MAX_COMMAND_TIMEOUT_SECS = 600;
