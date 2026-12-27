//! 每个会话共享一个互斥执行域，串行化手动浏览、启动与导入操作。
use std::future::Future;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

use parking_lot::Mutex;
use tokio::sync::{watch, Mutex as AsyncMutex, OwnedMutexGuard};
use tokio::time::Instant;

use super::process::{BrowserProcess, EventSink};

#[derive(Default)]
pub(super) struct Session {
    gate: Arc<AsyncMutex<()>>,
    pub(super) process: Mutex<Option<Arc<BrowserProcess>>>,
    active: Mutex<Option<watch::Sender<bool>>>,
    pub(super) preview: Arc<super::preview::PreviewRegistry>,
    generation: AtomicU64,
    stop_generation: AtomicU64,
    removing: AtomicBool,
}

impl Session {
    pub(super) fn mark_removing(&self) {
        self.removing.store(true, Ordering::Release);
    }

    pub(super) fn event_sink(self: &Arc<Self>, sink: EventSink) -> EventSink {
        let generation = self.generation.fetch_add(1, Ordering::AcqRel) + 1;
        let session = Arc::downgrade(self);
        Arc::new(move |name, value| {
            if session
                .upgrade()
                .is_some_and(|session| session.generation.load(Ordering::Acquire) == generation)
            {
                sink(name, value);
            }
        })
    }

    pub(super) async fn enter(self: &Arc<Self>, deadline: Instant) -> Result<Operation, String> {
        self.check_open()?;
        let stop_generation = self.stop_generation.load(Ordering::Acquire);
        let gate = tokio::select! {
            biased;
            _ = tokio::time::sleep_until(deadline) => return Err("[timeout] 等待浏览器执行权超时".into()),
            gate = self.gate.clone().lock_owned() => gate,
        };
        self.check_open()?;
        let (cancel, receiver) = watch::channel(false);
        {
            let mut active = self.active.lock();
            if self.stop_generation.load(Ordering::Acquire) != stop_generation {
                return Err("[cancelled] 浏览器排队操作已被停止".into());
            }
            *active = Some(cancel);
        }
        Ok(Operation {
            session: self.clone(),
            _gate: gate,
            receiver,
            completed: false,
        })
    }

    fn check_open(&self) -> Result<(), String> {
        if self.removing.load(Ordering::Acquire) {
            return Err("浏览器会话资源正在清理，请稍后重新操作".into());
        }
        Ok(())
    }

    pub(super) fn process(&self) -> Option<Arc<BrowserProcess>> {
        self.process.lock().clone()
    }

    pub(super) async fn stop(&self) -> Result<(), String> {
        {
            let active = self.active.lock();
            self.stop_generation.fetch_add(1, Ordering::AcqRel);
            if let Some(cancel) = active.as_ref() {
                cancel.send_replace(true);
            }
        }
        if let Some(process) = self.process() {
            process.terminate("浏览器已由用户停止").await?;
        }
        Ok(())
    }
}

pub(super) struct Operation {
    pub(super) session: Arc<Session>,
    _gate: OwnedMutexGuard<()>,
    receiver: watch::Receiver<bool>,
    completed: bool,
}

impl Drop for Session {
    fn drop(&mut self) {
        if let Some(process) = self.process.get_mut() {
            process.abort("浏览器会话宿主已关闭");
        }
    }
}

impl Operation {
    pub(super) fn complete(&mut self) {
        self.completed = true;
    }

    pub(super) async fn run<T>(
        &self,
        deadline: Instant,
        future: impl Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let reason = tokio::select! {
            biased;
            _ = cancelled(self.receiver.clone()) => "[cancelled] 浏览器操作已停止",
            _ = tokio::time::sleep_until(deadline) => "[timeout] 浏览器操作超过总执行预算",
            result = future => return result,
        };
        if let Some(process) = self.session.process() {
            process
                .terminate(reason)
                .await
                .map_err(|error| format!("浏览器停止未确认（触发原因：{reason}）：{error}"))?;
        }
        Err(reason.into())
    }
}

impl Drop for Operation {
    fn drop(&mut self) {
        if !self.completed {
            if let Some(process) = self.session.process() {
                process.abort("浏览器执行提前结束，已终止进程树");
            }
        }
        self.session.active.lock().take();
    }
}

async fn cancelled(mut receiver: watch::Receiver<bool>) {
    loop {
        if *receiver.borrow_and_update() {
            return;
        }
        if receiver.changed().await.is_err() {
            return;
        }
    }
}
