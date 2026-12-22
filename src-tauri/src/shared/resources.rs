//! 全资源集合原子仲裁（供会话目录写租约与 Python 运行目录互斥使用）。
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;

use parking_lot::Mutex;
use tokio::sync::{watch, Notify};
use tokio::time::Instant;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Resource {
    LocalFilesystem(PathBuf),
}

#[derive(Clone, Debug)]
pub(crate) struct Claim {
    pub resource: Resource,
    pub write: bool,
}

fn paths_overlap(a: &std::path::Path, b: &std::path::Path) -> bool {
    a.starts_with(b) || b.starts_with(a)
}

impl Claim {
    fn conflicts(&self, other: &Self) -> bool {
        if !self.write && !other.write {
            return false;
        }
        let (Resource::LocalFilesystem(a), Resource::LocalFilesystem(b)) =
            (&self.resource, &other.resource);
        paths_overlap(a, b)
    }
}

#[derive(Default)]
struct State {
    next_id: u64,
    waiting: BTreeMap<u64, Vec<Claim>>,
    active: BTreeMap<u64, Vec<Claim>>,
}

#[derive(Default)]
pub(crate) struct ResourceArbiter {
    state: Mutex<State>,
    changed: Notify,
}

pub(crate) struct ResourceLease {
    arbiter: Arc<ResourceArbiter>,
    id: u64,
}

impl Drop for ResourceLease {
    fn drop(&mut self) {
        {
            let mut state = self.arbiter.state.lock();
            state.waiting.remove(&self.id);
            state.active.remove(&self.id);
        }
        self.arbiter.changed.notify_waiters();
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum AcquireError {
    Cancelled,
    QueueTimeout { blocked_by: Option<Resource> },
}

impl AcquireError {
    pub(crate) fn timeout_message(&self) -> String {
        match self {
            AcquireError::QueueTimeout {
                blocked_by: Some(resource),
            } => format!(
                "错误：工具资源排队超时：{} 被其它运行独占，请稍后重试",
                resource.describe()
            ),
            _ => "错误：工具资源排队超时：所需资源被其它运行独占，请稍后重试".into(),
        }
    }
}

impl Resource {
    fn describe(&self) -> String {
        let Resource::LocalFilesystem(scope) = self;
        format!("工作区 {}", scope.display())
    }
}

pub(crate) struct ResourceReservation {
    lease: ResourceLease,
    claims: Vec<Claim>,
}

impl ResourceReservation {
    pub(crate) async fn wait(
        self,
        mut cancel: watch::Receiver<bool>,
        deadline: Instant,
    ) -> Result<ResourceLease, AcquireError> {
        loop {
            if *cancel.borrow() || cancel.has_changed().is_err() {
                return Err(AcquireError::Cancelled);
            }
            let acquired = {
                let mut state = self.lease.arbiter.state.lock();
                if find_blocker(&state, &self.claims, self.lease.id).is_none() {
                    state.waiting.remove(&self.lease.id);
                    state.active.insert(self.lease.id, self.claims.clone());
                    true
                } else {
                    false
                }
            };
            if acquired {
                return Ok(self.lease);
            }
            let notified = self.lease.arbiter.changed.notified();
            tokio::select! {
                _ = notified => {}
                _ = tokio::time::sleep_until(deadline) => {
                    let blocked_by = {
                        let state = self.lease.arbiter.state.lock();
                        find_blocker(&state, &self.claims, self.lease.id)
                    };
                    return Err(AcquireError::QueueTimeout { blocked_by });
                }
                _ = cancel.changed() => {
                    if *cancel.borrow() || cancel.has_changed().is_err() {
                        return Err(AcquireError::Cancelled);
                    }
                }
            }
        }
    }
}

impl ResourceArbiter {
    pub(crate) fn shared() -> Arc<Self> {
        static ARBITER: std::sync::OnceLock<Arc<ResourceArbiter>> = std::sync::OnceLock::new();
        ARBITER.get_or_init(|| Arc::new(Self::default())).clone()
    }

    pub(crate) fn reserve(self: &Arc<Self>, claims: Vec<Claim>) -> ResourceReservation {
        let lease = {
            let mut state = self.state.lock();
            let id = state.next_id;
            state.next_id = state
                .next_id
                .checked_add(1)
                .expect("resource ticket overflow");
            state.waiting.insert(id, claims.clone());
            ResourceLease {
                arbiter: self.clone(),
                id,
            }
        };
        ResourceReservation { lease, claims }
    }

    pub(crate) async fn acquire(
        self: &Arc<Self>,
        claims: Vec<Claim>,
        cancel: watch::Receiver<bool>,
        deadline: Instant,
    ) -> Result<ResourceLease, AcquireError> {
        self.reserve(claims).wait(cancel, deadline).await
    }
}

fn find_blocker(state: &State, claims: &[Claim], id: u64) -> Option<Resource> {
    state
        .active
        .values()
        .chain(state.waiting.range(..id).map(|(_, other)| other))
        .find_map(|others| {
            claims.iter().find_map(|claim| {
                others
                    .iter()
                    .find(|other| claim.conflicts(other))
                    .map(|other| other.resource.clone())
            })
        })
}
