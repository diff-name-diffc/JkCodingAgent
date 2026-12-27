//! `TermSessionRegistry`：终端会话登记、配额、惰性空闲回收与级联清理。
//!
//! SSH 启动握手与 tmux 探测/恢复由 startup 模块负责；这里只登记已成功启动
//! 的终端，并维护关闭、配额与清理语义。

mod cleanup;

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

use parking_lot::Mutex;

use super::session::{TermMeta, TermSession};
use super::startup::{run_template_command, start_terminal};
use super::{validate_tmux_session_name, TermHandlePayload, TermId, TermInfo, TermReadPayload};
use crate::ssh_tool::{SshSessionKey, SshSessionManager};

const PER_SERVER_LIMIT: usize = 4;
const GLOBAL_LIMIT: usize = 16;
/// 空闲回收：30 分钟无工具调用（对齐连接池口径）。
const IDLE_REAP_SECS: u64 = 30 * 60;
/// open 后等待首屏（提示符 / tmux UI / 立即退出）的窗口。
const FIRST_SCREEN_WAIT_MS: u64 = 2_000;
/// cols / rows 夹紧区间。
const COLS_RANGE: (usize, usize) = (40, 200);
const ROWS_RANGE: (usize, usize) = (10, 60);

pub(crate) enum TmuxPreference {
    Auto,
    Required,
    Off,
}

pub(crate) struct TermOpenParams {
    pub(crate) server_id: String,
    pub(crate) session_id: String,
    pub(crate) cols: usize,
    pub(crate) rows: usize,
    /// 终端启动命令；tmux 模式仅在新建远端会话时执行。
    pub(crate) command: Option<String>,
    pub(crate) tmux: TmuxPreference,
    pub(crate) tmux_session: Option<String>,
}

#[derive(Debug)]
pub(crate) enum TermError {
    NotFound(String),
    /// 配额超限：message 已附现有会话清单引导模型先 close。
    QuotaExceeded(String),
    /// 会话已终止仍尝试写入。
    Exited(String),
    /// 启动命令可能已在远端执行；必须先核实现场，禁止自动重跑。
    ExternalStateUnknown(String),
    Open(String),
    Read(String),
    Write(String),
}

/// 独立会话表：连接获取经 `open` 的 `manager` 参数注入（registry 不持有
/// manager，避免 Clone 循环）；会话建立后 TermSession 自持连接强引用。
#[derive(Clone, Default)]
pub(crate) struct TermSessionRegistry {
    inner: Arc<Mutex<HashMap<TermId, Arc<TermSession>>>>,
}

impl TermSessionRegistry {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) async fn open(
        &self,
        manager: &SshSessionManager,
        params: TermOpenParams,
    ) -> Result<TermHandlePayload, TermError> {
        self.reap_idle().await;
        let cols = params.cols.clamp(COLS_RANGE.0, COLS_RANGE.1);
        let rows = params.rows.clamp(ROWS_RANGE.0, ROWS_RANGE.1);

        // tmux 会话名：自定义值过白名单（模板命令的唯一模型可控输入）；
        // 缺省自动生成（跨连接恢复现场时模型显式传回同名值）。
        if let Some(name) = &params.tmux_session {
            validate_tmux_session_name(name).map_err(TermError::Open)?;
            if matches!(params.tmux, TmuxPreference::Off) {
                return Err(TermError::Open(
                    "tmux=off 不能与 tmux_session 同时使用；恢复现场请使用 tmux=auto".into(),
                ));
            }
        }

        check_open(
            &self.inner.lock(),
            &params.server_id,
            &params.session_id,
            params.tmux_session.as_deref(),
        )?;

        let server = manager
            .server_config_async(params.server_id.clone())
            .await
            .map_err(TermError::Open)?;
        let connection = manager
            .connection_for(
                SshSessionKey {
                    server_id: params.server_id.clone(),
                    session_id: params.session_id.clone(),
                },
                &server,
            )
            .await
            .map_err(TermError::Open)?;

        let started = start_terminal(&connection, &params, cols, rows).await?;

        let term_id = new_term_id();
        let session = TermSession::spawn(
            TermMeta {
                term_id: term_id.clone(),
                server_id: params.server_id,
                session_id: params.session_id,
                tmux_session: started.tmux_session,
                created_at: chrono::Utc::now(),
                anchor_instant: Instant::now(),
            },
            connection,
            started.channel,
            cols,
            rows,
            &started.initial_output,
        );
        // 等首屏（提示符 / tmux UI / 立即退出），PTY 被拒等异常也在此暴露。
        let payload = session.read_payload(FIRST_SCREEN_WAIT_MS, None).await;
        if payload.tmux_session.is_some() && payload.exited {
            session.close_channel().await;
            let message = format!(
                "tmux attach 立即退出（exit_code={:?}）：{}；{}",
                payload.exit_code,
                payload.screen,
                payload.note.as_deref().unwrap_or_default(),
            );
            let name = payload.tmux_session.as_deref().unwrap_or_default();
            return Err(if started.command_started {
                super::startup::command_state_unknown(name, &message)
            } else {
                TermError::Open(format!("{message}；远端会话 {name} 可能仍在，请先查询状态"))
            });
        }
        // 握手期间其它对话可能已占用配额或同名 tmux。复检与登记必须同锁完成。
        let registration = {
            let mut inner = self.inner.lock();
            let meta = &session.meta;
            check_open(
                &inner,
                &meta.server_id,
                &meta.session_id,
                meta.tmux_session.as_deref(),
            )
            .map(|()| {
                inner.insert(term_id.clone(), session.clone());
            })
        };
        if let Err(error) = registration {
            session.close_channel().await;
            if started.command_started {
                return Err(super::startup::command_state_unknown(
                    payload.tmux_session.as_deref().unwrap_or_default(),
                    "远端已启动，终端登记时发生配额或会话冲突",
                ));
            }
            if params.command.is_some() && payload.tmux_session.is_none() {
                return Err(TermError::ExternalStateUnknown(
                    "远端命令已发出，但终端登记时配额已满，结果未知，禁止自动重跑".into(),
                ));
            }
            return Err(error);
        }

        Ok(TermHandlePayload {
            term_id,
            screen: payload.screen,
            cursor: payload.cursor,
            tmux_session: payload.tmux_session,
            exited: payload.exited,
            exit_code: payload.exit_code,
            note: match (started.note, payload.note) {
                (Some(startup), Some(outcome)) => Some(format!("{startup}；{outcome}")),
                (startup, outcome) => startup.or(outcome),
            },
        })
    }

    #[cfg(test)]
    pub(crate) async fn send(&self, term_id: &str, text: &str) -> Result<(), TermError> {
        self.send_checked(term_id, text, false).await
    }

    #[cfg(test)]
    pub(crate) fn validate_paste_state(&self, term_id: &str) -> Result<(), TermError> {
        self.get(term_id)?
            .validate_paste_state()
            .map_err(TermError::Write)
    }

    pub(crate) async fn send_checked(
        &self,
        term_id: &str,
        text: &str,
        require_paste: bool,
    ) -> Result<(), TermError> {
        let session = self.get(term_id)?;
        super::validate_send_text(text).map_err(TermError::Write)?;
        if let Some(exit_code) = session.exit_status() {
            return Err(TermError::Exited(format!(
                "终端已退出（exit_code={}），无法继续发送",
                exit_code
                    .map(|code| code.to_string())
                    .unwrap_or_else(|| "未知".into())
            )));
        }
        session
            .send(text, require_paste)
            .await
            .map_err(TermError::Write)
    }

    /// 尺寸同步：channel window_change 与屏幕模型 resize 两侧一致（夹紧在此统一）。
    pub(crate) async fn resize(
        &self,
        term_id: &str,
        cols: usize,
        rows: usize,
    ) -> Result<(), TermError> {
        let session = self.get(term_id)?;
        let cols = cols.clamp(COLS_RANGE.0, COLS_RANGE.1);
        let rows = rows.clamp(ROWS_RANGE.0, ROWS_RANGE.1);
        if session.exit_status().is_some() {
            return Err(TermError::Exited(
                "终端已退出，无需调整尺寸（可 ssh_term_open 重开）".into(),
            ));
        }
        session.resize(cols, rows).await.map_err(TermError::Write)
    }

    pub(crate) async fn read(
        &self,
        term_id: &str,
        options: &super::TermReadOptions,
        cancel: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> Result<TermReadPayload, TermError> {
        let session = self.get(term_id)?;
        session
            .read_with_options(options, cancel)
            .await
            .map_err(TermError::Read)
    }

    pub(crate) async fn close(
        &self,
        term_id: &str,
        kill_tmux: bool,
    ) -> Result<TermHandlePayload, TermError> {
        let session = self.get(term_id)?;
        // 远端 kill 成功（或目标已不存在）才移除本地句柄；其它失败保留登记
        // 以便重试。tmux 会话常随其中进程退出而自动消亡，此时 kill-session
        // 报「can't find session / no server running」——目标已达成，按幂等
        // 成功继续清理，否则句柄永远无法释放（重试同样失败，只能等 reaper）。
        let mut kill_note_override = None;
        if kill_tmux {
            if let Some(name) = &session.meta.tmux_session {
                let result = run_template_command(
                    session.connection(),
                    &format!("tmux kill-session -t ={name}"),
                )
                .await
                .map_err(TermError::Write)?;
                if let Err(error) = result.ensure_success("终止 tmux 会话") {
                    if error.contains("can't find session") || error.contains("no server running") {
                        kill_note_override = Some(format!("tmux 会话 {name} 已不存在，视为已回收"));
                    } else {
                        return Err(TermError::Write(error));
                    }
                }
            }
        }
        session.close_channel().await;
        // 给 reader task 一点收口时间拿终态。
        let payload = session.read_payload(500, None).await;
        self.inner.lock().remove(term_id);
        let note = match (&session.meta.tmux_session, kill_note_override) {
            (_, Some(note)) => Some(note),
            (Some(name), None) if kill_tmux => {
                Some(format!("tmux 会话 {name} 已终止，远端现场已回收"))
            }
            (Some(name), None) => Some(format!(
                "终端已断开；tmux 会话 {name} 中仍在运行的程序可用同名 tmux_session 重新连接"
            )),
            (None, _) => Some("裸终端已关闭，不支持断连保活或同名恢复".into()),
        };
        Ok(TermHandlePayload {
            term_id: term_id.to_string(),
            screen: payload.screen,
            cursor: payload.cursor,
            tmux_session: session.meta.tmux_session.clone(),
            exited: payload.exited,
            exit_code: payload.exit_code,
            note,
        })
    }

    pub(crate) fn list(&self, server_id: Option<&str>) -> Vec<TermInfo> {
        let inner = self.inner.lock();
        inner
            .values()
            .filter(|term| server_id.is_none_or(|id| term.meta.server_id == id))
            .map(|term| term.info())
            .collect()
    }

    #[cfg(test)]
    pub(super) async fn peek_screen(&self, term_id: &str) -> Result<String, TermError> {
        Ok(self.get(term_id)?.read_payload(0, None).await.screen)
    }

    /// 终端 ID 在注册后不复用，只有创建它的对话可取得服务端信息。
    pub(crate) fn server_for(&self, session_id: &str, term_id: &str) -> Option<String> {
        self.inner
            .lock()
            .get(term_id)
            .filter(|term| term.meta.session_id == session_id)
            .map(|term| term.meta.server_id.clone())
    }

    fn get(&self, term_id: &str) -> Result<Arc<TermSession>, TermError> {
        self.inner.lock().get(term_id).cloned().ok_or_else(|| {
            TermError::NotFound(format!(
                "终端会话 {term_id} 不存在（可能已关闭或被空闲回收），可先 ssh_term_list 查看"
            ))
        })
    }

    /// 惰性空闲回收（对齐连接池 reaper 模式：入口顺带清理，不引后台任务）。
    /// 锁内只筛选，关闭动作在锁外执行。
    async fn reap_idle(&self) {
        let expired: Vec<Arc<TermSession>> = {
            let mut inner = self.inner.lock();
            let expired_ids: Vec<TermId> = inner
                .iter()
                .filter(|(_, term)| term.is_idle_for(IDLE_REAP_SECS))
                .map(|(id, _)| id.clone())
                .collect();
            expired_ids
                .iter()
                .filter_map(|id| inner.remove(id))
                .collect()
        };
        for term in expired {
            // tmux 会话保留现场（detach 语义）；裸终端随连接关闭终止远端进程。
            term.close_channel().await;
        }
    }
}

fn check_open(
    sessions: &HashMap<TermId, Arc<TermSession>>,
    server_id: &str,
    session_id: &str,
    tmux_name: Option<&str>,
) -> Result<(), TermError> {
    let on_server = |term: &&Arc<TermSession>| term.meta.server_id == server_id;
    if tmux_name.is_some()
        && sessions.values().filter(on_server).any(|term| {
            term.meta.session_id != session_id && term.meta.tmux_session.as_deref() == tmux_name
        })
    {
        return Err(TermError::Open("同名 tmux 会话正在其他对话中使用".into()));
    }
    let server_full = sessions.values().filter(on_server).count() >= PER_SERVER_LIMIT;
    if !server_full && sessions.len() < GLOBAL_LIMIT {
        return Ok(());
    }
    // 配额按服务器/全局统计，错误详情只展示当前对话的句柄。
    let infos: Vec<_> = sessions
        .values()
        .filter(|term| term.meta.session_id == session_id && (!server_full || on_server(term)))
        .map(|term| term.info())
        .collect();
    Err(TermError::QuotaExceeded(render_quota_message(&infos)))
}

/// 配额报错文案：附现有会话清单引导模型先 close。
fn render_quota_message(infos: &[super::TermInfo]) -> String {
    if infos.is_empty() {
        return format!("终端配额已满（每服务器 ≤{PER_SERVER_LIMIT}、全局 ≤{GLOBAL_LIMIT}）。请在其他对话关闭不再使用的终端后重试。");
    }
    let listing = infos
        .iter()
        .map(|info| {
            format!(
                "{}(server={}, tmux={:?}, exited={})",
                info.term_id, info.server_id, info.tmux_session, info.exited
            )
        })
        .collect::<Vec<_>>()
        .join("; ");
    format!(
        "终端会话配额超限（每服务器 ≤{PER_SERVER_LIMIT}、全局 ≤{GLOBAL_LIMIT}）。现有会话：{listing}。请先 ssh_term_close 释放，或 ssh_term_open 传同名 tmux_session 复用远端现场。"
    )
}

fn new_term_id() -> TermId {
    format!("term_{}", uuid::Uuid::new_v4().simple())
}
