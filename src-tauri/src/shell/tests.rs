#![cfg(unix)]
use super::*;
use tauri::ipc::InvokeResponseBody;
use tokio::time::{timeout, Duration};

fn run(shells: &Shells, script: &str) -> (String, mpsc::UnboundedReceiver<InvokeResponseBody>) {
    let (tx, rx) = mpsc::unbounded_channel();
    let output = Channel::<Response>::new(move |body| {
        tx.send(body).expect("接收端仍在线");
        Ok(())
    });
    let mut cmd = CommandBuilder::new("/bin/sh");
    cmd.args(["-c", script]);
    (shells.start(cmd, pty_size(80, 24), output).unwrap(), rx)
}

async fn collect(
    shells: &Shells,
    id: &str,
    mut rx: mpsc::UnboundedReceiver<InvokeResponseBody>,
) -> Vec<u8> {
    timeout(Duration::from_secs(8), async {
        let mut bytes = Vec::new();
        while let Some(message) = rx.recv().await {
            match message {
                InvokeResponseBody::Raw(data) => {
                    bytes.extend(data);
                    shells.send(id, ShellCommand::Consumed).await.unwrap();
                }
                InvokeResponseBody::Json(status) => {
                    let status: serde_json::Value = serde_json::from_str(&status).unwrap();
                    assert!(status["error"].is_null(), "{status}");
                    assert_eq!(status["closed"], true);
                    return bytes;
                }
            }
        }
        panic!("没有收到终端退出通知")
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn separate_channels_preserve_input_utf8_and_resize() {
    let shells = Shells::default();
    let (a, rx) = run(&shells, "read line; stty size; printf '回显 %s' \"$line\"");
    let (b, other) = run(&shells, "printf '另一个终端'");
    shells
        .send(&a, ShellCommand::Resize { cols: 91, rows: 27 })
        .await
        .unwrap();
    shells
        .send(
            &a,
            ShellCommand::Input {
                data: "中文\n".into(),
            },
        )
        .await
        .unwrap();
    let bytes = collect(&shells, &a, rx).await;
    let text = String::from_utf8(bytes).unwrap();
    assert!(text.contains("27 91"), "{text}");
    assert!(text.contains("回显 中文"), "{text}");
    assert_eq!(collect(&shells, &b, other).await, "另一个终端".as_bytes());
    assert!(shells.0.lock().is_empty());
}

#[tokio::test]
async fn output_exceeding_window_is_not_dropped() {
    let shells = Shells::default();
    let (id, rx) = run(&shells, "dd if=/dev/zero bs=65536 count=40 2>/dev/null");
    let bytes = collect(&shells, &id, rx).await;
    assert_eq!(bytes.len(), 40 * 65536);
    assert!(bytes.iter().all(|b| *b == 0));
}

#[tokio::test]
async fn late_stop_cannot_kill_reopened_terminal() {
    let shells = Shells::default();
    let (old, rx) = run(&shells, "read line");
    shells.send(&old, ShellCommand::Stop).await.unwrap();
    let (new, next) = run(&shells, "read line;printf 'new:%s' \"$line\"");
    assert_ne!(old, new);
    shells.send(&old, ShellCommand::Stop).await.unwrap();
    collect(&shells, &old, rx).await;
    shells
        .send(
            &new,
            ShellCommand::Input {
                data: "ok\n".into(),
            },
        )
        .await
        .unwrap();
    assert!(String::from_utf8(collect(&shells, &new, next).await)
        .unwrap()
        .contains("new:ok"));
}

#[tokio::test]
async fn shutdown_releases_reader_waiting_for_credits() {
    let shells = Shells::default();
    let (id, mut rx) = run(&shells, "exec cat /dev/zero");
    for _ in 0..IN_FLIGHT {
        let packet = timeout(Duration::from_secs(4), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(packet, InvokeResponseBody::Raw(_)));
    }
    assert!(timeout(Duration::from_millis(50), rx.recv()).await.is_err());
    shells.shutdown().await;
    collect(&shells, &id, rx).await;
}
