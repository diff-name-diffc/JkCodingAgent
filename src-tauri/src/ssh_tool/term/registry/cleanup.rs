//! 按会话回收 SSH 终端。仅识别工具生成的活动记录，不从普通命令文本推断归属。
use std::sync::Arc;

use super::{
    run_template_command, validate_tmux_session_name, SshSessionKey, SshSessionManager,
    TermSession, TermSessionRegistry,
};

impl TermSessionRegistry {
    /// 级联关闭某聊天会话的全部终端（session_delete / 清空消息 / 项目删除）。
    /// tmux 会话一并 kill（远端资源不残留，对齐「不能只清本地」纪律）；
    /// 再经审计反查回收「已失联」的 tmux 孤儿（注册表已移除但远端还活着）——
    /// 审计仅保留最近 100 条（全局修剪窗口），被修剪的旧记录查不到，孤儿
    /// 回收按设计 best-effort 接受该窗口；连接不可达容忍失败。
    pub(crate) async fn close_session_terms(&self, manager: &SshSessionManager, session_id: &str) {
        let mut handled: std::collections::HashSet<(String, String)> = Default::default();
        let targets: Vec<Arc<TermSession>> = {
            let inner = self.inner.lock();
            inner
                .values()
                .filter(|term| term.meta.session_id == session_id)
                .cloned()
                .collect()
        };
        for term in targets {
            match self.close(&term.meta.term_id, true).await {
                Ok(_) => {
                    if let Some(name) = &term.meta.tmux_session {
                        handled.insert((term.meta.server_id.clone(), name.clone()));
                    }
                }
                Err(error) => {
                    eprintln!("级联终止 SSH 终端 {} 失败：{error:?}", term.meta.term_id);
                    // 删除聊天仍须释放本地句柄；远端失败留给下方审计反查重试。
                    term.close_channel().await;
                    self.inner.lock().remove(&term.meta.term_id);
                }
            }
        }
        // 孤儿回收：审计反查该会话历史 open 过的 tmux 会话名，跳过刚处理的。
        let log = match manager.load_audit_async().await {
            Ok(log) => log,
            Err(error) => {
                eprintln!("读取终端清理审计失败：{error}");
                return;
            }
        };
        // 以服务器和名称的最新活动为准。先去重再判断归属，避免旧对话清理掉后来
        // 已由其他对话接管、随后又 detach 的现场。
        for record in log.records.iter().rev() {
            if record.exit_code.is_some() || record.duration_ms.is_some() || record.error.is_some()
            {
                continue;
            }
            let Some(name) = extract_tmux_session_name(&record.command) else {
                continue;
            };
            if !handled.insert((record.server_id.clone(), name.clone()))
                || record.session_id != session_id
                || record.command.starts_with("ssh_term_close ")
                || self.inner.lock().values().any(|term| {
                    term.meta.server_id == record.server_id
                        && term.meta.tmux_session.as_ref() == Some(&name)
                })
            {
                continue;
            }
            kill_tmux_orphan(manager, &record.server_id, &name, session_id).await;
        }
    }
}

/// 从审计 command 串提取 tmux 会话名：匹配 `ssh_term_open tmux new -A -s <name>`。
fn extract_tmux_session_name(command: &str) -> Option<String> {
    let rest = command
        .strip_prefix("ssh_term_open tmux new -A -s ")
        .or_else(|| command.strip_prefix("ssh_term_close tmux kill-session -t ="))?;
    let end = rest.find(' ').unwrap_or(rest.len());
    let name = &rest[..end];
    validate_tmux_session_name(name)
        .ok()
        .map(|()| name.to_string())
}

/// 经服务器连接 kill 一个失联的 tmux 孤儿会话（best-effort）。
async fn kill_tmux_orphan(
    manager: &SshSessionManager,
    server_id: &str,
    name: &str,
    session_id: &str,
) {
    let Ok(server) = manager.server_config_async(server_id.to_string()).await else {
        return;
    };
    let Ok(connection) = manager
        .connection_for(
            SshSessionKey {
                server_id: server_id.to_string(),
                session_id: session_id.to_string(),
            },
            &server,
        )
        .await
    else {
        return;
    };
    if let Err(error) = async {
        run_template_command(&connection, &format!("tmux kill-session -t ={name}"))
            .await?
            .ensure_success("回收孤儿 tmux 会话")
    }
    .await
    {
        eprintln!("回收 tmux 会话 {name} 失败：{error}");
    }
}

#[cfg(test)]
mod tests {
    use super::extract_tmux_session_name;

    #[test]
    fn extracts_name_from_open_audit_command() {
        assert_eq!(
            extract_tmux_session_name("ssh_term_open tmux new -A -s jkagent-install (80x24)"),
            Some("jkagent-install".to_string())
        );
        assert_eq!(
            extract_tmux_session_name("ssh_term_open tmux new -A -s jkagent-a_b-1 (120x40)"),
            Some("jkagent-a_b-1".to_string())
        );
        assert_eq!(extract_tmux_session_name("tmux new -A -s jkagent-x"), None);
        assert_eq!(
            extract_tmux_session_name("echo ssh_term_open tmux new -A -s jkagent-x"),
            None
        );
        assert_eq!(
            extract_tmux_session_name("ssh_term_close tmux kill-session -t =jkagent-x"),
            Some("jkagent-x".to_string())
        );
        assert_eq!(
            extract_tmux_session_name("ssh_term_open shell (80x24)"),
            None
        );
        assert_eq!(extract_tmux_session_name("ssh_term_close detach"), None);
    }
}
