//! 按会话回收 SSH 终端，释放本地句柄并终止对应远端 tmux 会话。
use std::sync::Arc;

use super::{TermSession, TermSessionRegistry};

impl TermSessionRegistry {
    /// 级联关闭某聊天会话的全部终端（session_delete / 清空消息 / 项目删除），
    /// tmux 会话一并 kill（远端资源不残留，对齐「不能只清本地」纪律）；连接不可达容忍失败。
    pub(crate) async fn close_session_terms(&self, session_id: &str) {
        let targets: Vec<Arc<TermSession>> = {
            let inner = self.inner.lock();
            inner
                .values()
                .filter(|term| term.meta.session_id == session_id)
                .cloned()
                .collect()
        };
        for term in targets {
            if let Err(error) = self.close(&term.meta.term_id, true).await {
                eprintln!("级联终止 SSH 终端 {} 失败：{error:?}", term.meta.term_id);
                // 删除聊天仍须释放本地句柄。
                term.close_channel().await;
                self.inner.lock().remove(&term.meta.term_id);
            }
        }
    }
}
