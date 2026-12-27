# SSH 目录同步

业务工具 `sync_directory` 属于 `ToolGroup::Ssh`，通过宿主内置 HTTP MCP（服务器名 `jk-tools`）暴露给 `tnbs-agent` 内核。聊天线程按分类 `allowed_tools`、项目线程按项目 `allowed_tools` 过滤工具白名单；架构会话不挂载业务 MCP。`ssh_profile` 是服务器配置 ID（`ssh_list_servers` 返回的 `id`），不是显示名称。

```json
{
  "ssh_profile": "customer-beijing-01",
  "source": "/absolute/authorized/path",
  "destination": "/opt/product/releases/v1.5.0",
  "delete": false,
  "dry_run": false
}
```

## 路径与同步语义

- `source` 先经 `PathSandboxHook` 预检，再在 `sync_tool.rs` 中以线程的 `session_root`（会话临时目录）和 `extra_allowed_dirs` 为授权范围经 `resolve_path` 解析与 canonicalize。建议模型传绝对路径。
- 上传 `source` **目录内容**，不在 `destination` 内再嵌套一层源目录名。禁止把应用配置根目录、SSH 凭据目录或 `.git` 等敏感目录作为源；`.git/` 与 `.jkcodingagent/` 始终排除，远端同名目录也不删除。
- `destination` 必须是非根目录的绝对 POSIX 路径，不能含 `.`、`..` 段或控制字符；`source` 同样拒绝控制字符。目标父目录须存在，末级目录由 rsync 创建。
- `delete=false` 保留远端多余文件；`delete=true` 使用 `--delete-delay` 删除目标目录中源端不存在的文件。`dry_run=true` 只预演不改远端文件，仍需完成 SSH 认证与 rsync 通信。
- 递归传输保留权限与修改时间，不保留 owner/group，不传输设备节点；符号链接不解引用并以 `--safe-links` 忽略指向源树外的链接。
- 不支持自定义 rsync 参数或提权参数。非零退出（含 23/24）、取消、超时都不能视为同步成功；同步不自动重试，远端可能已有部分变更。

## 依赖与认证

本机要求 rsync **3.1+**（含 `--protect-args`）与支持 `SSH_ASKPASS_REQUIRE=force` 的 OpenSSH **8.4+**；远端要求 rsync **3.0+**。macOS 自带 openrsync / rsync 2.6.9 不满足要求；查找逻辑按 PATH 及 `/opt/homebrew/bin`、`/usr/local/bin` 跳过旧版并使用验证通过的绝对路径，找不到合格版本直接报错。

复用现有 russh 连接的认证与 TOFU 指纹：先用已验证公钥写入专用临时 `known_hosts`，OpenSSH 以 `StrictHostKeyChecking=yes` 连接，不使用用户 SSH config、ssh-agent 或系统 known_hosts 替代应用信任记录。密码或私钥口令经临时 0700 目录内 0600 文件的 askpass 传递，不进入 argv、环境变量值或结果结构，结束后清理临时目录；系统崩溃可能残留系统临时目录。

## 执行、取消与结果

- 工具授权、路径校验与 SSH 认证通过后直接同步。`delete=true` 可能删除远端文件，建议先用 `dry_run=true` 检查变更。
- 阻塞文件与进程操作在 `spawn_blocking` 中执行。传输超时取服务器 `defaultTimeoutSecs`（1–300 秒），认证阶段共用该超时预算。业务 MCP 调用方当前不传进度回调，不发射桌面进度事件；取消或超时终止整个本地 rsync/OpenSSH 进程组并回收。
- 返回 MCP 文本 JSON，字段与 `SyncResult`（`camelCase`）一致：`sshProfile`、`source`、`destination`、`delete`、`dryRun`、`exitCode`、`cancelled`、`timedOut`、`durationMs`、`stdout`、`stderr`、`truncated`、`auditError`。
- 审计写入失败不掩盖已发生的同步结果（非致命时写入 `auditError`）；致命执行错误直接返回错误文本并附审计错误（如有）。审计记录摘要 stdout/stderr 各截断至 8000 字符。
