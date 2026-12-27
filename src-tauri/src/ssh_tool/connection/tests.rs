use std::pin::Pin;
use std::sync::Arc as StdArc;

use parking_lot::Mutex as PlMutex;

use super::*;

#[test]
fn host_key_fingerprint_is_hex_sha256_of_wire_blob() {
    // 锚定真实服务器（103.194.106.119）的 ed25519 公钥：
    // 与 ssh-keyscan 的 key blob 经 sha256 的 hex 结果一致——即迁移前
    // libssh2 host_key_hash(Sha256) 的格式，已有固定记录保持有效。
    let key = PublicKey::from_openssh(
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIORk9fRyJPh4Mnku0U5uWmIvgKvDv5PKdo/MgwX5WdTZ",
    )
    .unwrap();
    assert_eq!(
        host_key_fingerprint(&key).unwrap(),
        "e2720a9982b17cc99ac153b54cecff11944a30aceb5f16bba40a00a81d3498ca"
    );
}

#[test]
fn transient_errno_set_excludes_deterministic_refused() {
    // 瞬态网络状态错误：值得重试
    assert!(is_transient_connect_errno(libc::EHOSTUNREACH));
    assert!(is_transient_connect_errno(libc::ENETUNREACH));
    assert!(is_transient_connect_errno(libc::ETIMEDOUT));
    assert!(is_transient_connect_errno(libc::ECONNRESET));
    // ECONNREFUSED 是当刻确定性拒绝（端口未开/防火墙 REJECT），不重试
    assert!(!is_transient_connect_errno(libc::ECONNREFUSED));
}

#[test]
fn russh_io_error_transient_classification() {
    assert!(is_transient_connect_error(&russh::Error::IO(
        std::io::Error::from_raw_os_error(libc::EHOSTUNREACH)
    )));
    // 无 raw errno 的 io 错误（如 DNS 解析失败）不判瞬态：
    // 与主机名拼错无法区分，重试会掩盖配置问题。
    assert!(!is_transient_connect_error(&russh::Error::IO(
        std::io::Error::other("failed to lookup address")
    )));
    // 非 io 的 russh 错误（协议/密钥类）为确定性失败
    assert!(!is_transient_connect_error(&russh::Error::UnknownKey));
}

fn transient_error(message: &str) -> ConnectError {
    ConnectError {
        message: message.to_string(),
        transient: true,
        change: None,
    }
}

/// 测试用尝试序列的失败策略。
#[derive(Clone)]
enum FailMode {
    Succeed,
    /// 仅第 1 次尝试失败（验证瞬态重试成功路径）
    First(ConnectError),
    /// 每次尝试都失败（验证二次失败不再重试、消息标注）
    Always(ConnectError),
}

/// 计数器闭包：每次调用自增计数并按 `FailMode` 决定成败。
fn counting_attempt(
    counter: StdArc<PlMutex<u32>>,
    mode: FailMode,
) -> impl FnMut() -> Pin<Box<dyn Future<Output = Result<u32, ConnectError>> + Send>> {
    move || {
        let counter = counter.clone();
        let mode = mode.clone();
        Box::pin(async move {
            let mut attempt_no = counter.lock();
            *attempt_no += 1;
            let failure = match mode {
                FailMode::Succeed => None,
                FailMode::First(error) if *attempt_no == 1 => Some(error),
                FailMode::Always(error) => Some(error),
                FailMode::First(_) => None,
            };
            failure.map_or(Ok(7), Err)
        })
    }
}

#[tokio::test]
async fn transient_failure_is_retried_once_then_succeeds() {
    let counter = StdArc::new(PlMutex::new(0));
    let result = with_one_transient_retry(
        counting_attempt(
            counter.clone(),
            FailMode::First(transient_error("No route to host")),
        ),
        Duration::ZERO,
    )
    .await;

    assert_eq!(result.unwrap(), 7);
    assert_eq!(*counter.lock(), 2);
}

#[tokio::test]
async fn permanent_failure_is_not_retried() {
    let counter = StdArc::new(PlMutex::new(0));
    let result = with_one_transient_retry(
        counting_attempt(
            counter.clone(),
            FailMode::First(ConnectError::permanent("密码认证被拒绝".into())),
        ),
        Duration::ZERO,
    )
    .await;

    let error = result.unwrap_err();
    assert_eq!(error.message, "密码认证被拒绝");
    assert!(!error.transient);
    assert_eq!(*counter.lock(), 1);
}

#[tokio::test]
async fn transient_failure_twice_reports_retried_hint() {
    let counter = StdArc::new(PlMutex::new(0));
    let result = with_one_transient_retry(
        counting_attempt(
            counter.clone(),
            FailMode::Always(transient_error("No route to host")),
        ),
        Duration::ZERO,
    )
    .await;

    let error = result.unwrap_err();
    assert!(error.transient);
    assert!(error.message.starts_with("No route to host"));
    assert!(error.message.contains("已自动重试一次仍失败"));
    assert_eq!(*counter.lock(), 2);
}

#[tokio::test]
async fn success_on_first_attempt_skips_retry() {
    let counter = StdArc::new(PlMutex::new(0));
    let result = with_one_transient_retry(
        counting_attempt(counter.clone(), FailMode::Succeed),
        Duration::ZERO,
    )
    .await;

    assert_eq!(result.unwrap(), 7);
    assert_eq!(*counter.lock(), 1);
}
