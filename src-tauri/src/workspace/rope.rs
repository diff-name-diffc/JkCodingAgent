//! 大文件只读快照。每次打开分配独立句柄，迟到的关闭不会误删重新打开的标签。

use std::collections::HashMap;
use std::io::BufReader;

use anyhow::{ensure, Context, Result};
use parking_lot::Mutex;
use ropey::Rope;
use tauri::State;

use super::in_workspace;
use crate::agent::DispatcherState;
use crate::shared::error::{CommandResult, IntoCommandResult};

const MAX_LINES: usize = 256;
const MAX_BYTES: usize = 2 * 1024 * 1024;

#[derive(Default)]
pub(crate) struct RopeManager(Mutex<HashMap<String, Rope>>);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RopeMeta {
    session_id: String,
    line_count: usize,
    size_bytes: usize,
}

#[tauri::command]
pub async fn rope_open(
    state: State<'_, DispatcherState>,
    manager: State<'_, RopeManager>,
    path: String,
    project_path: String,
) -> CommandResult<RopeMeta> {
    let rope = in_workspace(&state, project_path, move |root| {
        let file = std::fs::File::open(root.file(&path)?)?;
        let rope = Rope::from_reader(BufReader::with_capacity(256 * 1024, file))
            .with_context(|| format!("无法读取 UTF-8 文本（{path}）"))?;
        ensure!(
            !rope.bytes().take(8192).any(|byte| byte == 0),
            "无法以文本预览二进制文件"
        );
        Ok(rope)
    })
    .await?;
    let meta = RopeMeta {
        session_id: uuid::Uuid::new_v4().to_string(),
        line_count: rope.len_lines(),
        size_bytes: rope.len_bytes(),
    };
    manager.0.lock().insert(meta.session_id.clone(), rope);
    Ok(meta)
}

fn read_lines(rope: &Rope, start: usize, count: usize) -> Result<Vec<String>> {
    ensure!(count <= MAX_LINES, "一次最多读取 {MAX_LINES} 行");
    let end = start.saturating_add(count).min(rope.len_lines());
    let mut bytes = 0;
    (start..end)
        .map(|index| {
            let line = rope.line(index);
            bytes += line.len_bytes();
            ensure!(
                bytes <= MAX_BYTES,
                "第 {} 行所在分页超过 2 MB，无法预览",
                index + 1
            );
            let mut text = line.to_string();
            if text.ends_with('\n') {
                text.pop();
            }
            if text.ends_with('\r') {
                text.pop();
            }
            Ok(text)
        })
        .collect()
}

#[tauri::command]
pub async fn rope_read_lines(
    manager: State<'_, RopeManager>,
    session_id: String,
    start_line: usize,
    max_lines: usize,
) -> CommandResult<Vec<String>> {
    // Rope 克隆只共享快照，复制行文本时不持会话表锁。
    let rope = manager
        .0
        .lock()
        .get(&session_id)
        .cloned()
        .ok_or("文件查看会话已关闭")?;
    tokio::task::spawn_blocking(move || read_lines(&rope, start_line, max_lines))
        .await
        .context("读取文本分页任务失败")
        .and_then(|result| result)
        .into_command_result()
}

#[tauri::command]
pub async fn rope_close(manager: State<'_, RopeManager>, session_id: String) -> CommandResult<()> {
    let removed = manager.0.lock().remove(&session_id);
    drop(removed);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_preserve_unicode_and_stop_at_last_line() {
        let text = Rope::from_str("第一行\r\nsecond\n末行");
        assert_eq!(read_lines(&text, 0, 1).unwrap(), ["第一行"]);
        assert_eq!(read_lines(&text, 1, 20).unwrap(), ["second", "末行"]);
        assert!(read_lines(&text, usize::MAX, 10).unwrap().is_empty());
        assert!(read_lines(&text, 0, MAX_LINES + 1).is_err());
        let long = Rope::from_str(&"a".repeat(MAX_BYTES + 1));
        assert!(read_lines(&long, 0, 1).is_err());
    }
}
