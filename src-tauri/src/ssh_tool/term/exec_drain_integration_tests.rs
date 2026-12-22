//! `ssh_exec`（exec channel）drain 判定的端到端回归：走真实 russh 通道，
//! 覆盖「静默不算交互」「超时算超时」「EOF 无退出码算未知」三条主路径。
//!
//! 归属说明：回环 SSH server 与内存库 fixture 在 `term::tests::support`，
//! 这里直接复用，避免第二套回环服务维护。

use std::time::Duration;

use super::support::{fixture_with, ServerBehavior};
use crate::test_util::TempDirGuard;

/// 后台启动器 + 静默等待的典型形态：输出 `launched` 后长时间无输出。
/// 改造前按 `timeout_secs/4`（8..60s）判交互阻塞并中止，改造后必须正常跑完。
#[tokio::test]
async fn silent_command_completes_instead_of_interactive_blocked() {
    let fx = fixture_with(ServerBehavior {
        command_delay: Some(Duration::from_millis(1_200)),
        command_output: Some(b"launched\n--- listening ---\n".to_vec()),
        ..Default::default()
    })
    .await;
    let workspace = TempDirGuard::new("ssh-exec-silent");

    let result = fx
        .manager
        .execute(
            workspace.path().to_path_buf(),
            "drain-silent-workspace".to_string(),
            "drain silent".to_string(),
            "loop-server".to_string(),
            "drain-silent".to_string(),
            "setsid nohup true & echo launched; sleep 25".to_string(),
            None,
            Some(30),
            None,
            None,
            false,
        )
        .await
        .expect("execute");

    assert!(
        !result.interactive_blocked,
        "静默不是交互证据：stdout={:?} stderr={:?}",
        result.stdout, result.stderr
    );
    assert_eq!(result.exit_code, 0);
    assert!(!result.external_state_unknown);
    assert!(result.stdout.contains("launched"));
    assert_eq!(result.prompt_hint, None, "静默结束不应带提示符诊断");
}

/// 硬超时才中止：返回 124 + 状态未知（不可重试），并且不是交互阻塞。
#[tokio::test]
async fn hard_timeout_reports_124_not_interactive() {
    let fx = fixture_with(ServerBehavior {
        command_delay: Some(Duration::from_secs(3)),
        command_output: Some(b"still running\n".to_vec()),
        ..Default::default()
    })
    .await;
    let workspace = TempDirGuard::new("ssh-exec-timeout");

    let result = fx
        .manager
        .execute(
            workspace.path().to_path_buf(),
            "drain-timeout-workspace".to_string(),
            "drain timeout".to_string(),
            "loop-server".to_string(),
            "drain-timeout".to_string(),
            "sleep 3".to_string(),
            None,
            Some(1),
            None,
            None,
            false,
        )
        .await
        .expect("execute");

    assert!(!result.interactive_blocked);
    assert_eq!(result.exit_code, 124);
    assert!(result.external_state_unknown);
    assert!(result.stderr.contains("硬超时"), "stderr={}", result.stderr);
}

/// 通道 EOF 但没带退出码：按「退出码未知」收口（-2），不得判成交互阻塞。
#[tokio::test]
async fn eof_without_exit_status_is_unknown_not_interactive() {
    let fx = fixture_with(ServerBehavior {
        command_output: Some(b"done\n".to_vec()),
        command_omit_status: true,
        ..Default::default()
    })
    .await;
    let workspace = TempDirGuard::new("ssh-exec-eof");

    let result = fx
        .manager
        .execute(
            workspace.path().to_path_buf(),
            "drain-eof-workspace".to_string(),
            "drain eof".to_string(),
            "loop-server".to_string(),
            "drain-eof".to_string(),
            "echo done".to_string(),
            None,
            Some(10),
            None,
            None,
            false,
        )
        .await
        .expect("execute");

    assert!(!result.interactive_blocked);
    assert_eq!(result.exit_code, -2, "退出码未知用 -2 与交互阻塞的 -1 区分");
    assert!(result.external_state_unknown);
    assert!(result.stdout.contains("done"));
}

/// 尾部停在提示符上但没等到 8 秒证据窗口就被硬超时收口：`interactive_blocked`
/// 必须为 false（不能凭猜测中止），但诊断为「像提示符」要让审计看得到——
/// 这正是「程序在读不可见的 /dev/tty 提示」的典型形态。
#[tokio::test]
async fn timeout_with_prompt_like_tail_reports_prompt_hint() {
    let fx = fixture_with(ServerBehavior {
        command_output: Some(b"Password: ".to_vec()),
        command_hold: true,
        ..Default::default()
    })
    .await;
    let workspace = TempDirGuard::new("ssh-exec-hint");

    let result = fx
        .manager
        .execute(
            workspace.path().to_path_buf(),
            "drain-hint-workspace".to_string(),
            "drain hint".to_string(),
            "loop-server".to_string(),
            "drain-hint".to_string(),
            "passwd".to_string(),
            None,
            Some(1),
            None,
            None,
            false,
        )
        .await
        .expect("execute");

    assert!(!result.interactive_blocked, "证据窗口未满不得判定交互阻塞");
    assert_eq!(result.exit_code, 124);
    assert_eq!(result.prompt_hint.as_deref(), Some("密码/口令提示"));
}
