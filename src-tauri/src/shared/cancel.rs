//! watch 通道取消信号的共享原语：等待与判定的唯一实现。
//!
//! - 掉线即取消时使用 [`wait_for_cancel`]。
//! - 掉线=不取消（发送方任务结束不等于要求取消）：使用
//!   [`wait_for_explicit_cancel`]，掉线后转入挂起，等价于无取消源。

use tokio::sync::watch;

/// 取消等待的终态：显式区分「信号置位」与「取消源掉线」。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CancelWaitOutcome {
    /// 取消信号已置位（watch 值为 true）。
    Cancelled,
    /// 取消源（watch sender）已掉线且从未置位。
    SourceDropped,
}

/// 异步等待取消：信号置位或取消源掉线即完成。
///
/// `None`（无取消源）永不完成，便于直接作为 `tokio::select!` 分支使用。
pub(crate) async fn wait_for_cancel(cancel: Option<watch::Receiver<bool>>) -> CancelWaitOutcome {
    let Some(mut rx) = cancel else {
        std::future::pending::<()>().await;
        unreachable!()
    };
    loop {
        // 先查当前值：已置位时不再等待下一次变更。
        if *rx.borrow() {
            return CancelWaitOutcome::Cancelled;
        }
        if rx.changed().await.is_err() {
            return CancelWaitOutcome::SourceDropped;
        }
    }
}

/// 掉线不取消策略：仅真实的信号置位触发完成；取消源掉线后转入挂起，
/// 语义等价于无取消源（`None`）。
pub(crate) async fn wait_for_explicit_cancel(cancel: Option<watch::Receiver<bool>>) {
    if let CancelWaitOutcome::SourceDropped = wait_for_cancel(cancel).await {
        std::future::pending::<()>().await;
    }
}

/// 可手动触发、可桥接上游 watch 取消的取消信号源。
///
/// - 内部持有 sender，生命周期内绝不掉线，避免下游把「sender 掉线」误判为取消；
/// - `cancel()` 幂等置位，供宿主超时兜底主动中止下游执行；
/// - 上游 sender 掉线（未置位）不触发取消；Drop 时中止桥接任务，不残留后台任务。
pub(crate) struct CancelSignal {
    tx: watch::Sender<bool>,
    relay: Option<tokio::task::JoinHandle<()>>,
}

impl CancelSignal {
    pub(crate) fn new(upstream: Option<watch::Receiver<bool>>) -> Self {
        let (tx, _rx) = watch::channel(false);
        let relay = upstream.map(|up| {
            let tx = tx.clone();
            tokio::spawn(async move {
                wait_for_explicit_cancel(Some(up)).await;
                tx.send_replace(true);
            })
        });
        Self { tx, relay }
    }

    pub(crate) fn receiver(&self) -> watch::Receiver<bool> {
        self.tx.subscribe()
    }

    pub(crate) fn cancel(&self) {
        self.tx.send_replace(true);
    }
}

impl Drop for CancelSignal {
    fn drop(&mut self) {
        if let Some(task) = self.relay.take() {
            task.abort();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn channel(initial: bool) -> (watch::Sender<bool>, watch::Receiver<bool>) {
        watch::channel(initial)
    }

    #[tokio::test]
    async fn wait_resolves_cancelled_when_signal_set() {
        let (tx, rx) = channel(false);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(20)).await;
            tx.send(true).unwrap();
        });
        assert_eq!(
            wait_for_cancel(Some(rx)).await,
            CancelWaitOutcome::Cancelled
        );
    }

    #[tokio::test]
    async fn wait_resolves_immediately_when_already_set() {
        let (_tx, rx) = channel(true);
        assert_eq!(
            wait_for_cancel(Some(rx)).await,
            CancelWaitOutcome::Cancelled
        );
    }

    #[tokio::test]
    async fn wait_resolves_source_dropped_when_sender_falls() {
        let (tx, rx) = channel(false);
        drop(tx);
        assert_eq!(
            wait_for_cancel(Some(rx)).await,
            CancelWaitOutcome::SourceDropped
        );
    }

    #[tokio::test]
    async fn wait_without_source_never_resolves() {
        let settled = tokio::time::timeout(Duration::from_millis(50), wait_for_cancel(None)).await;
        assert!(settled.is_err());
    }

    #[tokio::test]
    async fn explicit_cancel_ignores_dropped_source() {
        let (tx, rx) = channel(false);
        drop(tx);
        let settled = tokio::time::timeout(
            Duration::from_millis(50),
            wait_for_explicit_cancel(Some(rx)),
        )
        .await;
        assert!(settled.is_err());
    }

    #[tokio::test]
    async fn explicit_cancel_resolves_on_signal() {
        let (tx, rx) = channel(false);
        tx.send(true).unwrap();
        tokio::time::timeout(
            Duration::from_millis(50),
            wait_for_explicit_cancel(Some(rx)),
        )
        .await
        .expect("explicit cancel resolves on true");
    }

    #[tokio::test]
    async fn cancel_signal_manual_trigger_is_idempotent_and_keeps_sender_alive() {
        let signal = CancelSignal::new(None);
        let rx = signal.receiver();
        assert!(!*rx.borrow());
        signal.cancel();
        signal.cancel();
        assert_eq!(
            wait_for_cancel(Some(rx)).await,
            CancelWaitOutcome::Cancelled
        );
    }

    #[tokio::test]
    async fn cancel_signal_does_not_treat_dropped_upstream_as_cancel() {
        let (up_tx, up_rx) = channel(false);
        let signal = CancelSignal::new(Some(up_rx));
        drop(up_tx);
        let rx = signal.receiver();
        let settled = tokio::time::timeout(
            Duration::from_millis(50),
            wait_for_explicit_cancel(Some(rx.clone())),
        )
        .await;
        assert!(settled.is_err());
        assert!(!*rx.borrow());
    }

    #[tokio::test]
    async fn cancel_signal_propagates_upstream_explicit_cancel() {
        let (up_tx, up_rx) = channel(false);
        let signal = CancelSignal::new(Some(up_rx));
        up_tx.send(true).unwrap();
        tokio::time::timeout(
            Duration::from_millis(200),
            wait_for_explicit_cancel(Some(signal.receiver())),
        )
        .await
        .expect("upstream cancel propagates to signal receivers");
    }
}
