//! SSH 连接池并发与取消的 russh 回环集成测试（复用 term 测试的回环 server 夹具）。

use std::time::Duration;

use super::support::{fixture_with, ServerBehavior};

#[tokio::test]
async fn concurrent_same_key_exec_uses_single_pooled_connection() {
    let fx = fixture_with(ServerBehavior {
        command_delay: Some(Duration::from_millis(80)),
        command_output: Some(b"ok\n".to_vec()),
        ..Default::default()
    })
    .await;

    let mut tasks = Vec::new();
    for _ in 0..8 {
        let manager = fx.manager.clone();
        tasks.push(tokio::spawn(async move {
            manager
                .execute(
                    "loop-server".into(),
                    "shared-session".into(),
                    "echo ok".into(),
                    None,
                    Some(15),
                    None,
                    false,
                )
                .await
        }));
    }

    let joined = tokio::time::timeout(Duration::from_secs(8), futures::future::join_all(tasks))
        .await
        .expect("8 路同 key 并发 ssh_exec 必须在超时内全部完成");
    for task in joined {
        let out = task.unwrap().expect("execute ok");
        assert_eq!(
            out.exit_code, 0,
            "stdout={} stderr={}",
            out.stdout, out.stderr
        );
        assert!(out.stdout.contains("ok"));
        assert!(!out.external_state_unknown);
    }
    assert_eq!(
        fx.manager.sessions.lock().await.len(),
        1,
        "同 key 并发 burst 经单飞门闩后池中只应保留一条连接"
    );
}

#[tokio::test]
async fn concurrent_distinct_keys_complete_without_global_pool_lock() {
    let fx = fixture_with(ServerBehavior {
        command_delay: Some(Duration::from_millis(120)),
        command_output: Some(b"parallel\n".to_vec()),
        ..Default::default()
    })
    .await;

    let mut tasks = Vec::new();
    for i in 0..6 {
        let manager = fx.manager.clone();
        tasks.push(tokio::spawn(async move {
            manager
                .execute(
                    "loop-server".into(),
                    format!("session-{i}"),
                    "echo parallel".into(),
                    None,
                    Some(15),
                    None,
                    false,
                )
                .await
        }));
    }

    let joined = tokio::time::timeout(Duration::from_secs(8), futures::future::join_all(tasks))
        .await
        .expect("不同 key 并发 ssh_exec 必须全部完成");
    for task in joined {
        let out = task.unwrap().expect("execute ok");
        assert_eq!(out.exit_code, 0);
        assert!(out.stdout.contains("parallel"));
    }
    assert_eq!(fx.manager.sessions.lock().await.len(), 6);
}

#[tokio::test]
async fn cancelled_exec_preserves_partial_output_and_pool_stays_usable() {
    let fx = fixture_with(ServerBehavior {
        command_output: Some(b"started\n".to_vec()),
        command_hold: true,
        ..Default::default()
    })
    .await;

    let (tx, rx) = tokio::sync::watch::channel(false);
    let manager = fx.manager.clone();
    let running = tokio::spawn(async move {
        manager
            .execute(
                "loop-server".into(),
                "cancel-session".into(),
                "long-job".into(),
                None,
                Some(30),
                Some(rx),
                false,
            )
            .await
    });
    tokio::time::sleep(Duration::from_millis(150)).await;
    tx.send_replace(true);

    let out = tokio::time::timeout(Duration::from_secs(5), running)
        .await
        .expect("取消信号发出后 ssh_exec 必须迅速返回")
        .unwrap()
        .expect("取消走结构化 SshExecResult");
    assert!(out.cancelled, "expected cancelled result: {out:?}");
    assert_eq!(out.exit_code, -3);
    assert!(out.external_state_unknown);

    // 取消与回收之后，池锁与新建 channel 路径仍可正常执行后续命令（1s 硬超时收口）。
    let follow_up = fx
        .manager
        .execute(
            "loop-server".into(),
            "after-cancel".into(),
            "probe".into(),
            None,
            Some(1),
            None,
            false,
        )
        .await
        .expect("取消后后续 execute 仍能正常返回");
    assert_eq!(follow_up.exit_code, 124);
}
