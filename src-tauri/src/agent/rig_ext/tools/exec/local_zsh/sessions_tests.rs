//! 监督器行为测试：真实终态等待、取消按进程组终止、tty 模式、
//! 注册表会话隔离与 cwd/TMPDIR 传递。

use super::*;
use crate::test_util::TempDirGuard;

fn context(guard: &TempDirGuard, workspace_id: &str, timeout_secs: u64) -> SupervisorContext {
    let run_dir = guard.path().join("run");
    std::fs::create_dir_all(&run_dir).unwrap();
    SupervisorContext {
        workspace_id: workspace_id.to_string(),
        command: String::new(),
        run_dir,
        audit_dir: guard.path().to_path_buf(),
        temp_dir: Some(guard.path().join("tmp")),
        review: crate::ssh_tool::SshAuditReview {
            allowed: true,
            user_approved: false,
            reason: "测试放行".to_string(),
        },
        exec_timeout_secs: timeout_secs,
        cancel_rx: None,
        history_with_cwd: false,
    }
}

#[tokio::test]
async fn reap_grace_settles_unknown_exit_for_unreapable_child() {
    // 根因回归：终止信号后进程若短期不退出（D 状态），收尸等待必须在
    // 宽限内按「退出码未知」收口，不能让监督器永不结算。用不响应终止的
    // 存活子进程模拟：不 kill，直接等收尸宽限耗尽。
    tokio::time::pause();
    let child = Command::new("sleep")
        .arg("60")
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut child = SupervisedChild::Pipes(child);
    let task = tokio::spawn(async move { wait_child_reap(&mut child).await });
    tokio::time::advance(REAP_GRACE + Duration::from_secs(1)).await;
    let outcome = task.await.unwrap();
    assert_eq!(outcome.exit_code, None);
}

#[tokio::test]
async fn fast_command_finishes_with_output() {
    let guard = TempDirGuard::new("zsh-fast");
    let mut ctx = context(&guard, "fast-test", 30);
    ctx.command = "print -r -- hello-supervisor".to_string();
    let run = start_command(ctx, false).unwrap();
    let finished = wait_for_completion(&run).await;
    assert_eq!(finished.exit_code, Some(0));
    assert!(
        finished.stdout.contains("hello-supervisor"),
        "{:?}",
        finished.stdout
    );
    assert!(finished.audit_error.is_none(), "{:?}", finished.audit_error);
    reap(&run.run_id, "fast-test");
}

#[tokio::test]
async fn cd_function_and_directory_change_execute_in_zsh() {
    let guard = TempDirGuard::new("zsh-cd-function");
    let nested = guard.path().join("run/nested");
    std::fs::create_dir_all(&nested).unwrap();
    let nested = nested.canonicalize().unwrap();
    let mut ctx = context(&guard, "cd-function-test", 30);
    ctx.command = "cd() { builtin cd \"$@\"; }\ncd nested\npwd -P".to_string();
    let run = start_command(ctx, false).unwrap();
    let finished = wait_for_completion(&run).await;
    assert_eq!(finished.exit_code, Some(0));
    assert_eq!(finished.stdout.trim(), nested.to_str().unwrap());
    assert!(finished.audit_error.is_none(), "{:?}", finished.audit_error);
    reap(&run.run_id, "cd-function-test");
}

#[tokio::test]
async fn slow_command_waits_for_real_exit_and_late_output() {
    let guard = TempDirGuard::new("zsh-completion");
    let mut ctx = context(&guard, "completion-test", 30);
    ctx.command = "sleep 0.2; print -r -- late-output".to_string();
    let run = start_command(ctx, false).unwrap();
    let finished = wait_for_completion(&run).await;
    assert_eq!(finished.exit_code, Some(0));
    assert!(finished.stdout.contains("late-output"));
    assert!(finished.duration_ms >= 100, "{:?}", finished.duration_ms);
    reap(&run.run_id, "completion-test");
    assert!(lookup(&run.run_id, "completion-test").is_none());
}

#[tokio::test]
async fn cancellation_kills_the_process_group() {
    let guard = TempDirGuard::new("zsh-cancel");
    let mut ctx = context(&guard, "cancel-test", 30);
    ctx.command = "sleep 30 & wait".to_string();
    let (cancel_tx, cancel_rx) = watch::channel(false);
    ctx.cancel_rx = Some(cancel_rx);
    cancel_tx.send(true).expect("request cancellation");

    let run = start_command(ctx, false).unwrap();
    let finished = wait_for_completion(&run).await;
    assert!(finished.cancelled);
    assert!(!finished.timed_out);
    reap(&run.run_id, "cancel-test");
}

#[tokio::test]
async fn hard_timeout_terminates_and_reports() {
    let guard = TempDirGuard::new("zsh-timeout");
    let mut ctx = context(&guard, "timeout-test", 1);
    ctx.command = "sleep 30".to_string();
    let run = start_command(ctx, false).unwrap();
    let finished = wait_for_completion(&run).await;
    assert!(finished.timed_out);
    assert!(!finished.cancelled);
    reap(&run.run_id, "timeout-test");
}

#[tokio::test]
async fn tty_mode_merges_output_and_exits_cleanly() {
    let guard = TempDirGuard::new("zsh-tty");
    let mut ctx = context(&guard, "tty-test", 30);
    ctx.command = "print -r -- tty-hello; print -r -- tty-stderr 1>&2".to_string();
    let run = start_command(ctx, true).unwrap();
    let finished = wait_for_completion(&run).await;
    assert_eq!(finished.exit_code, Some(0));
    assert!(
        finished.stdout.contains("tty-hello") && finished.stdout.contains("tty-stderr"),
        "PTY 输出应合并到 stdout：{:?}",
        finished.stdout
    );
    reap(&run.run_id, "tty-test");
}

#[tokio::test]
async fn registry_scopes_runs_to_their_session() {
    let guard = TempDirGuard::new("zsh-scope");
    let mut ctx = context(&guard, "session-a", 30);
    ctx.command = "sleep 1".to_string();
    let run = start_command(ctx, false).unwrap();
    assert!(lookup(&run.run_id, "session-a").is_some());
    assert!(
        lookup(&run.run_id, "session-b").is_none(),
        "跨会话探测必须按不存在处理"
    );
    let finished = wait_for_completion(&run).await;
    assert_eq!(finished.exit_code, Some(0));
    reap(&run.run_id, "session-a");
}

#[tokio::test]
async fn selected_cwd_and_tmpdir_reach_the_child_process() {
    let guard = TempDirGuard::new("zsh-environment");
    let base = guard.path().canonicalize().unwrap();
    let project = base.join("project");
    let temp = base.join("session-tmp");
    for path in [&project, &temp] {
        std::fs::create_dir_all(path).unwrap();
    }
    let ctx = SupervisorContext {
        workspace_id: "env-test".to_string(),
        command: "pwd; print -r -- \"$TMPDIR\"".to_string(),
        run_dir: project.clone(),
        audit_dir: base.clone(),
        temp_dir: Some(temp.clone()),
        review: crate::ssh_tool::SshAuditReview {
            allowed: true,
            user_approved: false,
            reason: String::new(),
        },
        exec_timeout_secs: 30,
        cancel_rx: None,
        history_with_cwd: false,
    };
    let run = start_command(ctx, false).unwrap();
    let finished = wait_for_completion(&run).await;
    assert_eq!(finished.exit_code, Some(0));
    let lines: Vec<&str> = finished.stdout.lines().collect();
    assert_eq!(
        lines,
        vec![project.to_str().unwrap(), temp.to_str().unwrap()],
        "cwd 与 TMPDIR 应传递给子进程：{:?}",
        finished.stdout
    );
    reap(&run.run_id, "env-test");
}
