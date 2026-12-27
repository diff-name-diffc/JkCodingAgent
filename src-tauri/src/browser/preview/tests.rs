use super::*;
use crate::browser::process;
use tokio::process::Command;
use tokio::sync::Notify;

#[tokio::test]
async fn leases_are_bounded_independent_and_expire_without_starting_browser() {
    let manager = BrowserManager::default();
    manager
        .preview_set("session", "view".into(), true)
        .await
        .unwrap();
    let session = manager.session("session").await;
    assert!(session.process().is_none());
    let now = Instant::now();
    let registry = PreviewRegistry::default();
    for i in 0..MAX_OBSERVERS {
        registry.set(i.to_string(), true, now).unwrap();
    }
    assert!(registry.set("overflow".into(), true, now).is_err());
    registry.set("0".into(), false, now).unwrap();
    registry
        .set("manual".into(), true, now + Duration::from_secs(3))
        .unwrap();
    let snapshot = registry.snapshot(now + Duration::from_secs(8));
    assert_eq!(snapshot["observers"].as_array().unwrap().len(), 1);
    assert_eq!(snapshot["observers"][0]["observerId"], "manual");
    assert_eq!(snapshot["observers"][0]["leaseMs"], 3_000);
    assert!(snapshot["observers"][0].get("toolCallId").is_none());
    registry
        .set("replacement".into(), true, now + Duration::from_secs(12))
        .unwrap();
    assert_eq!(
        registry.snapshot(now + Duration::from_secs(12))["observers"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[tokio::test]
async fn attach_projects_existing_leases_and_coalesces_changes_while_ipc_is_pending() {
    let fixture = crate::test_util::TempDirGuard::new("browser-preview-worker");
    let release = fixture.path().join("release");
    let seen = Arc::new(Mutex::new(Vec::new()));
    let changed = Arc::new(Notify::new());
    let observed = seen.clone();
    let notify = changed.clone();
    let sink: process::EventSink = Arc::new(move |name, value| {
        if name == "browser-log" && value.get("preview").is_some() {
            observed.lock().push(value["preview"].clone());
            notify.notify_one();
        }
    });
    let mut command = Command::new("python3");
    command
        .args([
            "-u",
            "-c",
            r#"
import json,pathlib,sys,time
release=pathlib.Path(sys.argv[1])
for line in sys.stdin:
    req=json.loads(line)
    if req['method']=='set_preview':
        print(json.dumps({'event':'log','sessionId':'session','preview':req['params']}),flush=True)
        while not release.exists(): time.sleep(.005)
    print(json.dumps({'id':req['id'],'ok':True,'result':{}}),flush=True)
"#,
        ])
        .arg(&release);
    let process = process::spawn(command, "session".into(), sink).unwrap();
    let registry = Arc::new(PreviewRegistry::default());
    registry.set("view".into(), true, Instant::now()).unwrap();
    registry.attach(&process);
    registry.attach(&process);
    tokio::time::timeout(Duration::from_secs(2), changed.notified())
        .await
        .unwrap();
    assert_eq!(seen.lock()[0]["revision"], 1);
    assert_eq!(seen.lock()[0]["observers"][0]["observerId"], "view");
    for _ in 0..20 {
        registry.set("view".into(), true, Instant::now()).unwrap();
    }
    registry.set("view".into(), false, Instant::now()).unwrap();
    std::fs::write(&release, "go").unwrap();
    tokio::time::timeout(Duration::from_secs(2), changed.notified())
        .await
        .unwrap();
    assert_eq!(seen.lock().len(), 2);
    assert_eq!(seen.lock()[1]["revision"], 22);
    assert_eq!(seen.lock()[1]["observers"], json!([]));
    assert_eq!(Arc::strong_count(&registry), 1);
    process.terminate("测试回收").await.unwrap();
}

#[tokio::test]
async fn timeout_keeps_request_alive_until_late_ack_then_sends_only_latest_revision() {
    let previews = Arc::new(Mutex::new(Vec::new()));
    let preview_ready = Arc::new(Notify::new());
    let timeout_reported = Arc::new(Notify::new());
    let (observed, ready, failed) = (
        previews.clone(),
        preview_ready.clone(),
        timeout_reported.clone(),
    );
    let sink: process::EventSink = Arc::new(move |name, value| {
        if name == "browser-log" && value.get("preview").is_some() {
            observed.lock().push(value["preview"].clone());
            ready.notify_one();
        }
        if name == "browser-preview-error" {
            failed.notify_one();
        }
    });
    // 首个预览 ACK 由独立协议命令放行；服务持续读 stdin，能识别违规的并发第二请求。
    let mut command = Command::new("python3");
    command.args([
        "-u",
        "-c",
        r#"
import json,sys
count=0
pending=None
for line in sys.stdin:
    req=json.loads(line)
    if req['method']=='set_preview':
        count+=1
        print(json.dumps({'event':'log','sessionId':'session','preview':req['params']}),flush=True)
        if count==1:
            pending=req['id']
            continue
    if req['method']=='release_preview':
        print(json.dumps({'id':pending,'ok':True,'result':{}}),flush=True)
    print(json.dumps({'id':req['id'],'ok':True,'result':{'previewCount':count}}),flush=True)
"#,
    ]);
    let process = process::spawn(command, "session".into(), sink).unwrap();
    let registry = Arc::new(PreviewRegistry::default());
    registry.set("view".into(), true, Instant::now()).unwrap();
    registry.attach(&process);
    tokio::time::timeout(Duration::from_secs(2), preview_ready.notified())
        .await
        .unwrap();

    tokio::time::pause();
    for _ in 0..20 {
        registry.set("view".into(), true, Instant::now()).unwrap();
    }
    registry.set("view".into(), false, Instant::now()).unwrap();
    tokio::time::advance(Duration::from_secs(2)).await;
    timeout_reported.notified().await;
    tokio::task::yield_now().await;
    tokio::time::resume();

    // 模拟后续普通命令继续使用相同 JSONL 管道，既不能被杀，也不能收到破损协议。
    let probe = tokio::time::timeout(Duration::from_secs(2), process.request("probe", json!({})))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        probe["previewCount"], 1,
        "超时报告不能切断未确认请求并发出第二个预览"
    );
    assert!(process.is_alive());
    process.request("release_preview", json!({})).await.unwrap();
    tokio::time::timeout(Duration::from_secs(2), preview_ready.notified())
        .await
        .unwrap();
    assert_eq!(previews.lock().len(), 2);
    assert_eq!(previews.lock()[1]["revision"], 22);
    assert_eq!(previews.lock()[1]["observers"], json!([]));
    process.terminate("测试回收").await.unwrap();
}
