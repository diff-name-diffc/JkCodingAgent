//! `ssh_log_discover` 实现：只探测容器清单与文件存在性/大小，不下载日志正文。

use serde_json::{json, Value};

use crate::agent::command_history::{self, CommandHistoryStatus};
use crate::agent::log_snapshot::model::{ssh_session_id, LogSource};
use crate::agent::log_snapshot::update::validate_text_file;
use crate::agent::ssh_review::command_gate::{authorize_ssh_command, SshCommandGateRequest};
use crate::agent::tool_error::ToolError;
use crate::agent::tools_core::{BusinessToolDeps, ToolOutput};
use crate::shared::path::{boolish_arg, resolve_path, string_arg, string_array_arg, u64_arg};
use crate::ssh_tool::SshExecResult;

pub(crate) async fn run(deps: &BusinessToolDeps, args: &Value) -> Result<ToolOutput, ToolError> {
    let server_id = string_arg(args, "server_id");
    let remote_files: Vec<String> = string_array_arg(args, "remote_files")
        .unwrap_or_default()
        .into_iter()
        .take(8)
        .collect();
    let local_files: Vec<String> = string_array_arg(args, "local_files")
        .unwrap_or_default()
        .into_iter()
        .take(8)
        .collect();
    if server_id.is_none() && !remote_files.is_empty() {
        return Err(ToolError::new("错误：remote_files 需要同时提供 server_id"));
    }
    let sudo = boolish_arg(args, "sudo").unwrap_or(false);
    let timeout = u64_arg(args, "timeout_secs").map(|v| v.clamp(1, 300));

    let mut files = discover_local(deps, local_files).await?;
    if let Some(server) = server_id.as_deref() {
        for path in remote_files {
            let source = LogSource::SshFile {
                server_id: server.to_string(),
                path,
                sudo,
            };
            source
                .validate()
                .map_err(|e| ToolError::new(format!("错误：{e}")))?;
            let stat_command = remote_stat_command(&source)?;
            match execute_remote(deps, args, server, &stat_command, sudo, timeout).await {
                Ok(result) if result.exit_code == 0 && !result.external_state_unknown => {
                    let size = result
                        .stdout
                        .trim()
                        .strip_prefix("size=")
                        .and_then(|v| v.trim().parse::<u64>().ok());
                    match size {
                        Some(size) => files.push(json!({"source": source, "size_bytes": size})),
                        None => files.push(json!({
                            "source": source,
                            "error": "无法解析远端文件大小",
                            "stdout": result.stdout,
                        })),
                    }
                }
                Ok(result) => files.push(json!({
                    "source": source,
                    "error": format!("远端文件不可读取（exit={}）", result.exit_code),
                    "stderr": result.stderr,
                    "externalStateUnknown": result.external_state_unknown,
                })),
                Err(error) => return Err(error),
            }
        }
    }

    let mut containers = Vec::new();
    let mut containers_truncated = false;
    let mut docker_error: Option<String> = None;
    if let Some(server) = server_id.filter(|_| boolish_arg(args, "include_docker").unwrap_or(true))
    {
        let command = "docker ps -a --no-trunc --format '{{json .}}'";
        match execute_remote(deps, args, &server, command, sudo, timeout).await {
            Ok(result) if result.exit_code == 0 && !result.external_state_unknown => {
                let lines: Vec<&str> = result.stdout.lines().collect();
                containers_truncated = lines.len() > 200 || result.truncated;
                for line in lines.into_iter().take(200) {
                    let Ok(value) = serde_json::from_str::<Value>(line) else {
                        continue;
                    };
                    let id = value.get("ID").and_then(Value::as_str).unwrap_or_default();
                    let name = value.get("Names").and_then(Value::as_str).unwrap_or(id);
                    if id.is_empty() {
                        continue;
                    }
                    containers.push(json!({
                        "id": id,
                        "name": name,
                        "image": value.get("Image").and_then(Value::as_str),
                        "state": value.get("State").and_then(Value::as_str),
                        "status": value.get("Status").and_then(Value::as_str),
                        "source": LogSource::Docker {
                            server_id: server.clone(),
                            container: id.to_string(),
                            sudo,
                        }
                    }));
                }
            }
            Ok(result) => {
                docker_error = Some(format!(
                    "Docker 容器发现失败（exit={}）：{}",
                    result.exit_code,
                    result.stderr.trim()
                ));
            }
            Err(error) => {
                docker_error = Some(error.message);
            }
        }
    }

    ToolOutput::json_pretty(&json!({
        "containers": containers,
        "containers_truncated": containers_truncated,
        "docker_error": docker_error,
        "files": files,
        "next": "确认来源后用 ssh_log_snapshot_update 同步并自动建索引"
    }))
}

async fn discover_local(
    deps: &BusinessToolDeps,
    paths: Vec<String>,
) -> Result<Vec<Value>, ToolError> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let root = deps.session_root.clone();
    let extra = deps.extra_allowed_dirs.clone();
    tokio::task::spawn_blocking(move || {
        let mut results = Vec::with_capacity(paths.len());
        for raw in paths {
            let resolved = resolve_path(&root, true, &extra, &raw).and_then(|path| {
                let canonical = path
                    .canonicalize()
                    .map_err(|e| format!("无法访问文件：{e}"))?;
                let path = resolve_path(&root, true, &extra, &canonical.to_string_lossy())?;
                let metadata = std::fs::metadata(&path).map_err(|e| e.to_string())?;
                if !metadata.is_file() {
                    return Err("不是普通文件".to_string());
                }
                validate_text_file(&path).map_err(|failure| failure.message)?;
                Ok((path, metadata.len()))
            });
            match resolved {
                Ok((path, size)) => results.push(json!({
                    "source": LogSource::LocalFile { path: path.to_string_lossy().into_owned() },
                    "size_bytes": size
                })),
                Err(error) => results.push(json!({"path": raw, "error": error})),
            }
        }
        results
    })
    .await
    .map_err(|e| ToolError::new(format!("错误：本地日志发现任务失败：{e}")))
}

fn remote_stat_command(source: &LogSource) -> Result<String, ToolError> {
    let LogSource::SshFile { path, .. } = source else {
        return Err(ToolError::new("错误：远端文件来源类型不匹配"));
    };
    let quoted = crate::ssh_tool::shell_single_quote(path);
    Ok(format!(
        "if [ -f {quoted} ]; then printf 'size='; wc -c < {quoted}; else printf 'not a regular file\\n' >&2; exit 3; fi"
    ))
}

async fn execute_remote(
    deps: &BusinessToolDeps,
    args: &Value,
    server_id: &str,
    command: &str,
    sudo: bool,
    timeout: Option<u64>,
) -> Result<SshExecResult, ToolError> {
    let session_id = ssh_session_id(&deps.workspace_id, "discovery");
    let review = authorize_ssh_command(SshCommandGateRequest {
        manager: &deps.ssh_manager,
        workspace: &deps.session_root,
        workspace_id: &deps.workspace_id,
        session_title: "",
        server_id,
        session_id: &session_id,
        tool_name: "ssh_log_discover",
        command,
        stdin: None,
        elevate: sudo,
        args,
        screen_context: None,
        review_context: &deps.review_context,
        cancel_rx: None,
    })
    .await?;
    let result = deps
        .ssh_manager
        .execute(
            deps.session_root.clone(),
            deps.workspace_id.clone(),
            String::new(),
            server_id.to_string(),
            session_id,
            command.to_string(),
            None,
            timeout,
            None,
            review,
            sudo,
        )
        .await
        .map_err(|failure| ToolError::new(format!("错误：{}", failure.message)))?;
    command_history::record(
        &deps.workspace_id,
        "ssh_log_discover",
        server_id,
        command,
        CommandHistoryStatus::Executed,
        &format!("exit={} truncated={}", result.exit_code, result.truncated),
    );
    Ok(result)
}
