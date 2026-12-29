//! 业务工具调用诊断日志（`~/.jkcodingagent/logs/tool-calls.jsonl`）。
//!
//! - 打包后的 `.app` 在 macOS 上通常看不到 `eprintln!` 输出，工具卡死 / 超时无法事后定位；
//! - 写入走有界 `sync_channel` + 专用 OS 线程落盘，调用方 `try_send` 绝不阻塞 async worker；
//! - 队列满时丢弃并计数，绝不因诊断日志拖慢业务调用；
//! - 单文件超过 16 MiB 轮转为 `tool-calls.1.jsonl`（只保留一份历史），磁盘占用有上限；
//! - 遵守日志最小化约束：只记录时间、事件、trace 标识、分组、工具名、状态码与耗时 / 预算，
//!   不记录参数原文、远端命令或工具输出（可能含凭据或敏感业务数据）。

use std::fs::{self, File, OpenOptions};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, OnceLock};
use std::time::Duration;

use serde::Serialize;

const LOG_FILE_NAME: &str = "tool-calls.jsonl";
const ROTATED_FILE_NAME: &str = "tool-calls.1.jsonl";
const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;
const CHANNEL_CAPACITY: usize = 4_096;
const RECV_POLL_INTERVAL: Duration = Duration::from_millis(500);

#[derive(Debug)]
pub(crate) struct ToolTraceRecord {
    pub event: &'static str,
    pub trace_id: String,
    pub group: String,
    pub tool: String,
    pub status: String,
    pub code: Option<String>,
    pub elapsed_ms: u64,
    pub budget_ms: u64,
}

#[derive(Serialize)]
struct SerializedTrace<'a> {
    ts: String,
    event: &'a str,
    trace_id: &'a str,
    group: &'a str,
    tool: &'a str,
    status: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<&'a str>,
    elapsed_ms: u64,
    budget_ms: u64,
}

struct TraceFile {
    path: PathBuf,
    rotated_path: PathBuf,
    writer: Option<BufWriter<File>>,
    lines_since_rotate_check: usize,
}

impl TraceFile {
    fn open(log_dir: &Path) -> io::Result<Self> {
        fs::create_dir_all(log_dir)?;
        let path = log_dir.join(LOG_FILE_NAME);
        let writer = open_append(&path)?;
        Ok(Self {
            path,
            rotated_path: log_dir.join(ROTATED_FILE_NAME),
            writer: Some(writer),
            lines_since_rotate_check: 0,
        })
    }

    fn writer_mut(&mut self) -> &mut BufWriter<File> {
        self.writer
            .as_mut()
            .expect("trace writer is only None during rotation")
    }

    fn write_record(&mut self, record: &ToolTraceRecord) -> io::Result<()> {
        if self.lines_since_rotate_check >= 50 {
            self.rotate_if_oversized()?;
            self.lines_since_rotate_check = 0;
        }
        let payload = serde_json::to_string(&SerializedTrace {
            ts: chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            event: record.event,
            trace_id: &record.trace_id,
            group: &record.group,
            tool: &record.tool,
            status: &record.status,
            code: record.code.as_deref(),
            elapsed_ms: record.elapsed_ms,
            budget_ms: record.budget_ms,
        })
        .map_err(io::Error::other)?;
        let writer = self.writer_mut();
        writer.write_all(payload.as_bytes())?;
        writer.write_all(b"\n")?;
        self.lines_since_rotate_check += 1;
        Ok(())
    }

    fn flush(&mut self) -> io::Result<()> {
        self.rotate_if_oversized()?;
        self.writer_mut().flush()
    }

    fn rotate_if_oversized(&mut self) -> io::Result<()> {
        let oversized = fs::metadata(&self.path)
            .map(|meta| meta.len() > MAX_FILE_BYTES)
            .unwrap_or(false);
        if !oversized {
            return Ok(());
        }
        if let Some(mut old) = self.writer.take() {
            old.flush()?;
            drop(old);
        }
        let rename_result = (|| -> io::Result<()> {
            match fs::remove_file(&self.rotated_path) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => return Err(error),
            }
            fs::rename(&self.path, &self.rotated_path)
        })();
        // 无论 rename 成败都重新以追加方式打开主文件：成功则新建空文件，失败则保留原文件内容继续写。
        self.writer = Some(open_append(&self.path)?);
        rename_result
    }
}

fn open_append(path: &Path) -> io::Result<BufWriter<File>> {
    let file = OpenOptions::new().create(true).append(true).open(path)?;
    Ok(BufWriter::new(file))
}

fn emit_loop(log_dir: &Path, rx: mpsc::Receiver<ToolTraceRecord>) {
    let mut writer = match TraceFile::open(log_dir) {
        Ok(file) => Some(file),
        Err(error) => {
            eprintln!("[tool-trace] 无法打开工具诊断日志：{error}");
            None
        }
    };
    loop {
        match rx.recv_timeout(RECV_POLL_INTERVAL) {
            Ok(first) => {
                let mut batch = vec![first];
                for _ in 0..63 {
                    match rx.try_recv() {
                        Ok(next) => batch.push(next),
                        Err(_) => break,
                    }
                }
                if let Some(file) = writer.as_mut() {
                    for record in &batch {
                        if let Err(error) = file.write_record(record) {
                            eprintln!("[tool-trace] 写入工具诊断日志失败：{error}");
                            break;
                        }
                    }
                    let _ = file.writer_mut().flush();
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Some(file) = writer.as_mut() {
                    let _ = file.flush();
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                if let Some(file) = writer.as_mut() {
                    for record in rx.try_iter() {
                        let _ = file.write_record(&record);
                    }
                    let _ = file.writer_mut().flush();
                }
                break;
            }
        }
    }
}

fn sender() -> Option<&'static mpsc::SyncSender<ToolTraceRecord>> {
    static SENDER: OnceLock<Option<mpsc::SyncSender<ToolTraceRecord>>> = OnceLock::new();
    SENDER
        .get_or_init(|| {
            // 单元测试禁止写入真实用户 ~/.jkcodingagent 目录；文件读写与轮转由 TempDirGuard 单测覆盖。
            if cfg!(test) {
                return None;
            }
            let log_dir = crate::agent::config::resolve_home_dir().ok()?.join("logs");
            let (tx, rx) = mpsc::sync_channel(CHANNEL_CAPACITY);
            std::thread::Builder::new()
                .name("tool-trace-writer".into())
                .spawn(move || emit_loop(&log_dir, rx))
                .ok()?;
            Some(tx)
        })
        .as_ref()
}

pub(crate) fn emit(record: ToolTraceRecord) {
    static DROPPED: AtomicU64 = AtomicU64::new(0);
    let Some(tx) = sender() else {
        return;
    };
    if let Err(mpsc::TrySendError::Full(_)) = tx.try_send(record) {
        let dropped = DROPPED.fetch_add(1, Ordering::Relaxed) + 1;
        if dropped.is_power_of_two() {
            eprintln!("[tool-trace] 诊断日志队列已满，累计丢弃 {dropped} 条事件");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    #[test]
    fn trace_file_writes_json_lines_and_rotates_cleanly() {
        let dir = TempDirGuard::new("tool-trace-rotate");
        let log_dir = dir.path().join("logs");
        let mut file = TraceFile::open(&log_dir).expect("open trace file");
        let record = ToolTraceRecord {
            event: "end",
            trace_id: "trace-1".into(),
            group: "ssh".into(),
            tool: "ssh_exec".into(),
            status: "timeout".into(),
            code: Some("timeout".into()),
            elapsed_ms: 1_234,
            budget_ms: 230_000,
        };
        file.write_record(&record).unwrap();
        file.flush().unwrap();
        let content = fs::read_to_string(log_dir.join(LOG_FILE_NAME)).unwrap();
        assert_eq!(content.lines().count(), 1);
        let parsed: serde_json::Value = serde_json::from_str(content.trim()).unwrap();
        assert_eq!(parsed["tool"], "ssh_exec");
        assert_eq!(parsed["status"], "timeout");
        assert_eq!(parsed["elapsed_ms"], 1234);
        assert!(parsed.get("command").is_none());

        // 写入超过 16 MiB 的原始字节后，下一次 flush 触发轮转并新建空主文件。
        let pad = "y".repeat(MAX_FILE_BYTES as usize + 1024);
        file.writer_mut().write_all(pad.as_bytes()).unwrap();
        file.flush().unwrap();
        assert!(log_dir.join(ROTATED_FILE_NAME).is_file());
        file.write_record(&record).unwrap();
        file.flush().unwrap();
        let live = fs::read_to_string(log_dir.join(LOG_FILE_NAME)).unwrap();
        assert_eq!(live.lines().count(), 1);
        assert!(live.starts_with('{'));
        assert!(live.contains("\"trace_id\":\"trace-1\""));
        let rotated_meta = fs::metadata(log_dir.join(ROTATED_FILE_NAME)).unwrap();
        assert!(rotated_meta.len() >= MAX_FILE_BYTES);
    }
}
