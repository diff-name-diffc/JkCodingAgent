//! 会话上传、Python 执行与删除共用目录写租约。父子目录互斥，无关目录可并行。
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Duration;

use parking_lot::Mutex;
use tokio::sync::Notify;

struct Queue {
    next_id: u64,
    paths: BTreeMap<u64, Vec<PathBuf>>,
}

static QUEUE: Mutex<Queue> = Mutex::new(Queue {
    next_id: 0,
    paths: BTreeMap::new(),
});
static CHANGED: Notify = Notify::const_new();

pub(crate) struct DirectoryLease(u64);

impl Drop for DirectoryLease {
    fn drop(&mut self) {
        QUEUE.lock().paths.remove(&self.0);
        CHANGED.notify_waiters();
    }
}

impl DirectoryLease {
    fn reserve(paths: Vec<PathBuf>) -> Self {
        let mut queue = QUEUE.lock();
        let id = queue.next_id;
        queue.next_id = id.checked_add(1).expect("目录租约编号溢出");
        queue.paths.insert(id, paths);
        Self(id)
    }

    // 同时检查已持有和排在前面的请求。重叠请求不会越过前面的写者。
    fn blocker(&self) -> Option<PathBuf> {
        let queue = QUEUE.lock();
        let paths = &queue.paths[&self.0];
        queue
            .paths
            .range(..self.0)
            .flat_map(|(_, earlier)| earlier)
            .find(|other| {
                paths
                    .iter()
                    .any(|own| own.starts_with(other) || other.starts_with(own))
            })
            .cloned()
    }
}

/// 整批申请。等待中的 future 被取消时也由 Drop 撤销排队。
pub(crate) async fn acquire_directories(
    paths: Vec<PathBuf>,
    wait: Duration,
) -> Result<DirectoryLease, String> {
    let lease = DirectoryLease::reserve(paths);
    let deadline = tokio::time::Instant::now() + wait;
    loop {
        // 必须先订阅再检查，防止恰好在检查结束时错过释放通知。
        let notified = CHANGED.notified();
        let Some(blocker) = lease.blocker() else {
            return Ok(lease);
        };
        if tokio::time::timeout_at(deadline, notified).await.is_err() {
            return Err(format!(
                "等待目录写入权限超时：{} 正被其他操作使用",
                blocker.display()
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    #[tokio::test(start_paused = true)]
    async fn conflicting_sets_queue_in_order_and_drop_unblocks_the_next_request() {
        let root = TempDirGuard::new("directory-leases");
        let a = root.path().join("a");
        let b = root.path().join("b");
        let wait = Duration::from_secs(2);
        let first = acquire_directories(vec![a.join("child")], wait)
            .await
            .unwrap();
        let queued = DirectoryLease::reserve(vec![a.clone(), b.clone()]);
        assert!(queued.blocker().is_some());
        let later = DirectoryLease::reserve(vec![b.clone()]);
        assert_eq!(later.blocker(), Some(b));
        let independent = acquire_directories(vec![root.path().join("a1")], wait)
            .await
            .unwrap();
        drop(first);
        assert!(queued.blocker().is_none());
        drop(queued);
        assert!(later.blocker().is_none());
        drop(independent);
    }

    #[tokio::test(start_paused = true)]
    async fn timeout_and_cancellation_release_the_whole_reservation() {
        let root = TempDirGuard::new("directory-lease-cancel");
        let a = root.path().join("a");
        let b = root.path().join("b");
        let wait = Duration::from_secs(1);
        let _first = acquire_directories(vec![a.clone()], wait).await.unwrap();
        let blocked = vec![a.join("child"), b.clone()];
        assert!(acquire_directories(blocked.clone(), wait).await.is_err());
        let task = tokio::spawn(acquire_directories(blocked, wait));
        tokio::task::yield_now().await;
        task.abort();
        assert!(task.await.is_err());
        assert!(acquire_directories(vec![b], wait).await.is_ok());
    }
}
