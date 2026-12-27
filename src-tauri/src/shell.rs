//! 本地项目终端。每次打开都分配独立 ID 与二进制输出通道，关闭后迟到的消息不影响新终端。
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::Arc;

use parking_lot::Mutex;
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use tauri::ipc::{Channel, Response};
use tokio::sync::{mpsc, Semaphore};

use crate::agent::DispatcherState;
use crate::platform::get_login_shell_env;
use crate::shared::error::CommandResult;

const READ_SIZE: usize = 64 * 1024;
const IN_FLIGHT: usize = 8;

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum ShellCommand {
    Input { data: String },
    Resize { cols: u16, rows: u16 },
    Consumed,
    Stop,
}

struct Port {
    sender: mpsc::Sender<ShellCommand>,
    window: Arc<Semaphore>,
    killer: Box<dyn portable_pty::ChildKiller + Send + Sync>,
}

impl Port {
    // 输入可能因子进程不读 stdin 而阻塞。停止和输出额度不能排在写队列后面。
    fn stop(mut self) {
        self.window.close();
        if let Err(error) = self.killer.kill() {
            eprintln!("停止本地终端失败：{error}");
        }
    }
}

#[derive(Clone, Default)]
pub(crate) struct Shells(Arc<Mutex<HashMap<String, Port>>>);

impl Shells {
    pub(crate) async fn shutdown(&self) {
        let handles = std::mem::take(&mut *self.0.lock());
        if let Err(error) = tokio::task::spawn_blocking(move || {
            for port in handles.into_values() {
                port.stop()
            }
        })
        .await
        {
            eprintln!("关闭本地终端任务失败：{error}")
        }
    }

    async fn send(&self, id: &str, command: ShellCommand) -> CommandResult<()> {
        match command {
            ShellCommand::Stop => {
                let port = self.0.lock().remove(id);
                if let Some(port) = port {
                    tokio::task::spawn_blocking(|| port.stop())
                        .await
                        .map_err(|e| format!("停止终端任务失败：{e}"))?;
                }
                Ok(())
            }
            ShellCommand::Consumed => {
                let window = self.0.lock().get(id).map(|port| port.window.clone());
                if let Some(window) = window {
                    if window.available_permits() < IN_FLIGHT {
                        window.add_permits(1)
                    }
                }
                Ok(())
            }
            _ => {
                let tx = self
                    .0
                    .lock()
                    .get(id)
                    .map(|port| port.sender.clone())
                    .ok_or("终端已关闭")?;
                tx.send(command).await.map_err(|_| "终端已关闭".to_owned())
            }
        }
    }

    fn start(
        &self,
        cmd: CommandBuilder,
        size: PtySize,
        output: Channel<Response>,
    ) -> CommandResult<String> {
        let pair = native_pty_system()
            .openpty(size)
            .map_err(|e| e.to_string())?;
        let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);

        let id = uuid::Uuid::new_v4().to_string();
        let (tx, mut rx) = mpsc::channel(64);
        let window = Arc::new(Semaphore::new(IN_FLIGHT));
        self.0.lock().insert(
            id.clone(),
            Port {
                sender: tx,
                window: window.clone(),
                killer: child.clone_killer(),
            },
        );
        let credits = window.clone();
        let channel = output.clone();
        // 同一个写线程独占全部可变句柄。注册表不在锁内执行 PTY I/O。
        tokio::task::spawn_blocking(move || {
            while let Some(command) = rx.blocking_recv() {
                let result = match command {
                    ShellCommand::Input { data } => {
                        writer.write_all(data.as_bytes()).map_err(|e| e.to_string())
                    }
                    ShellCommand::Resize { cols, rows } => pair
                        .master
                        .resize(pty_size(cols, rows))
                        .map_err(|e| e.to_string()),
                    ShellCommand::Consumed | ShellCommand::Stop => {
                        unreachable!("控制命令不进入写队列")
                    }
                };
                if let Err(error) = result {
                    if !credits.is_closed() {
                        notify(&channel, serde_json::json!({"error":error}));
                    }
                    break;
                }
            }
            credits.close();
            drop(writer);
            drop(pair.master);
            if !matches!(child.try_wait(), Ok(Some(_))) {
                if let Err(error) = child.kill() {
                    eprintln!("终止本地终端失败：{error}")
                }
                if let Err(error) = child.wait() {
                    eprintln!("等待本地终端退出失败：{error}")
                }
            }
        });
        let registry = self.clone();
        let key = id.clone();
        tokio::task::spawn_blocking(move || {
            let result = read_output(reader, &window, &output);
            let handle = registry.0.lock().remove(&key);
            drop(handle);
            notify(
                &output,
                serde_json::json!({"closed":true,"error":result.err()}),
            );
        });
        Ok(id)
    }
}

fn pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.max(1),
        rows: rows.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn notify(channel: &Channel<Response>, status: serde_json::Value) {
    if let Err(error) = channel.send(Response::new(status.to_string())) {
        eprintln!("终端状态发送失败：{error}");
    }
}

/// 由 xterm 的写入完成回调归还额度。保留跨帧 UTF-8 和控制序列的原始字节。
fn read_output(
    mut reader: Box<dyn Read + Send>,
    window: &Semaphore,
    output: &Channel<Response>,
) -> CommandResult<()> {
    let mut buf = [0; READ_SIZE];
    let runtime = tokio::runtime::Handle::current();
    loop {
        let size = match reader.read(&mut buf) {
            Ok(0) => return Ok(()),
            Ok(size) => size,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e.to_string()),
        };
        let Ok(permit) = runtime.block_on(window.acquire()) else {
            return Ok(());
        };
        permit.forget();
        output
            .send(Response::new(buf[..size].to_vec()))
            .map_err(|e| e.to_string())?;
    }
}

#[tauri::command]
pub async fn open_shell(
    state: tauri::State<'_, DispatcherState>,
    shells: tauri::State<'_, Shells>,
    project_id: String,
    cols: u16,
    rows: u16,
    output: Channel<Response>,
) -> CommandResult<String> {
    let db = state.db().clone();
    let registry = shells.inner().clone();
    tokio::task::spawn_blocking(move || {
        let path =
            crate::project::registered_root(&db, &project_id).map_err(|e| format!("{e:#}"))?;
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_owned());
        let mut cmd = CommandBuilder::new(shell);
        cmd.cwd(path);
        for (key, value) in get_login_shell_env() {
            cmd.env(key, value);
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        registry.start(cmd, pty_size(cols, rows), output)
    })
    .await
    .map_err(|e| format!("打开终端任务失败：{e}"))?
}

#[tauri::command]
pub async fn shell_command(
    shells: tauri::State<'_, Shells>,
    shell_id: String,
    command: ShellCommand,
) -> CommandResult<()> {
    shells.send(&shell_id, command).await
}

#[cfg(test)]
mod tests;
