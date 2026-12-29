use std::time::Duration;

use tokio::sync::watch;

use super::pool::POOL_LOCK_TIMEOUT_SECS;
use super::*;

fn test_key(server: &str, session: &str) -> SshSessionKey {
    SshSessionKey {
        server_id: server.to_string(),
        session_id: session.to_string(),
    }
}

#[tokio::test]
async fn key_gate_is_per_key_and_prunes_idle_entries() {
    let dir = crate::test_util::TempDirGuard::new("ssh-pool-gates");
    let db = crate::agent::db::DispatcherDb::new(dir.path().join("pool.sqlite3")).unwrap();
    let manager = SshSessionManager::new(db.pool());

    let gate_a1 = manager.key_gate(&test_key("s1", "a")).await.unwrap();
    let gate_a2 = manager.key_gate(&test_key("s1", "a")).await.unwrap();
    let gate_b = manager.key_gate(&test_key("s1", "b")).await.unwrap();
    assert!(Arc::ptr_eq(&gate_a1, &gate_a2));
    assert!(!Arc::ptr_eq(&gate_a1, &gate_b));
    drop((gate_a1, gate_a2, gate_b));

    // 塞满 64 个无活跃持有者的门闩后，下一次取门闩会清理 strong_count == 1 的空闲项。
    for i in 0..70 {
        let gate = manager
            .key_gate(&test_key("s2", &format!("k{i}")))
            .await
            .unwrap();
        drop(gate);
    }
    let map = manager.key_gates.lock().await;
    assert!(
        map.len() < 10,
        "空闲门闩应被自动清理，实际残留 {} 项",
        map.len()
    );
}

#[tokio::test(start_paused = true)]
async fn pool_lock_wait_times_out_instead_of_blocking_forever() {
    let dir = crate::test_util::TempDirGuard::new("ssh-pool-lock-timeout");
    let db = crate::agent::db::DispatcherDb::new(dir.path().join("pool.sqlite3")).unwrap();
    let manager = SshSessionManager::new(db.pool());

    let held = manager.lock_sessions().await.unwrap();
    let other = manager.clone();
    let waiter = tokio::spawn(async move { other.lock_sessions().await.map(|_| ()) });
    tokio::task::yield_now().await;
    tokio::time::advance(Duration::from_secs(POOL_LOCK_TIMEOUT_SECS + 1)).await;
    let result = waiter.await.unwrap();
    assert!(result.is_err());
    drop(held);
}

#[tokio::test]
async fn idle_reaper_skips_without_blocking_when_pool_lock_is_held() {
    let dir = crate::test_util::TempDirGuard::new("ssh-pool-reap-skip");
    let db = crate::agent::db::DispatcherDb::new(dir.path().join("pool.sqlite3")).unwrap();
    let manager = SshSessionManager::new(db.pool());

    let held = manager.lock_sessions().await.unwrap();
    let before = manager.last_reap_ms.load(Ordering::Relaxed);
    let result = tokio::time::timeout(Duration::from_millis(100), async {
        manager.maybe_reap_idle_connections();
    })
    .await;
    assert!(result.is_ok(), "回收必须非阻塞立即返回");
    let after = manager.last_reap_ms.load(Ordering::Relaxed);
    assert_ne!(before, after, "节流窗口内最后一次尝试时间应推进");
    // 再次立即调用不重复扫描也不改动时间戳。
    manager.maybe_reap_idle_connections();
    assert_eq!(manager.last_reap_ms.load(Ordering::Relaxed), after);
    drop(held);
}

#[tokio::test]
async fn drop_all_advances_epoch_and_drop_session_does_not_panic_when_empty() {
    let dir = crate::test_util::TempDirGuard::new("ssh-pool-epoch");
    let db = crate::agent::db::DispatcherDb::new(dir.path().join("pool.sqlite3")).unwrap();
    let manager = SshSessionManager::new(db.pool());

    let e0 = manager.epoch.load(Ordering::Relaxed);
    manager.drop_all().await;
    let e1 = manager.epoch.load(Ordering::Relaxed);
    assert_eq!(e1, e0 + 1);
    manager.drop_session(&test_key("missing", "none")).await;
}

#[tokio::test]
async fn connect_cancellable_returns_immediately_when_already_cancelled() {
    let dir = crate::test_util::TempDirGuard::new("ssh-pool-cancel");
    let db = crate::agent::db::DispatcherDb::new(dir.path().join("pool.sqlite3")).unwrap();
    let manager = SshSessionManager::new(db.pool());
    let server = SshServerConfig {
        id: "s-cancel".into(),
        name: "s-cancel".into(),
        enabled: true,
        host: "127.0.0.1".into(),
        port: 1,
        username: "nobody".into(),
        password: String::new(),
        auth_method: SshAuthMethod::Key,
        private_key_path: String::new(),
        private_key_passphrase: String::new(),
        description: String::new(),
        tags: Vec::new(),
        default_timeout_secs: 30,
        max_output_bytes: 4096,
    };
    let (tx, rx) = watch::channel(true);
    let result = tokio::time::timeout(Duration::from_millis(500), async {
        manager
            .connection_for_cancellable(test_key("s-cancel", "s"), &server, Some(rx))
            .await
    })
    .await
    .expect("pre-cancelled connection_for must return promptly");
    let err = result.err().expect("cancelled connect must return Err");
    assert!(err.contains("已取消"), "{err}");
    drop(tx);
}
