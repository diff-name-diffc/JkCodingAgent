//! 内核按创建时间分页，分类和自定义标题在本地过滤。过滤后补足当前页，
//! 避免首页恰好全是其他项目时会话列表或搜索结果为空。

use super::*;
use std::collections::HashSet;

pub(super) struct ThreadFilter {
    pub kind: Option<String>,
    pub category_id: Option<String>,
    pub project_id: Option<String>,
    pub project_path: Option<String>,
    pub archived: Option<bool>,
    pub needle: Option<String>,
}

impl ThreadFilter {
    fn matches(&self, t: &KernelThreadSummary) -> bool {
        self.kind.as_ref().is_none_or(|k| k == &t.kind)
            && self
                .category_id
                .as_ref()
                .is_none_or(|c| c.is_empty() || c == &t.category_id)
            && self
                .project_id
                .as_deref()
                .is_none_or(|id| id.is_empty() || t.project_id.as_deref() == Some(id))
            && self.needle.as_deref().is_none_or(|needle| {
                t.title.to_lowercase().contains(needle)
                    || t.first_user_message
                        .as_deref()
                        .is_some_and(|m| m.to_lowercase().contains(needle))
            })
    }

    pub(super) async fn fetch(
        &self,
        kernel: &KernelManager,
        state: &DispatcherState,
        page_size: u32,
        token: String,
    ) -> Result<KernelThreadListPage, String> {
        let cwd = if self.kind.as_deref() == Some("project") {
            match self.project_path.as_deref().filter(|s| !s.is_empty()) {
                Some(path) => state
                    .validate_project_workspace(path)
                    .await?
                    .display()
                    .to_string(),
                None => String::new(),
            }
        } else {
            String::new()
        };
        let (client, _) = kernel.ensure_client().await?;
        let db = state.db().clone();
        let archived = self.archived;
        self.collect(page_size, token, |page_size, page_token| {
            let mut client = client.clone();
            let db = db.clone();
            let request = ListThreadsRequest {
                cwd: cwd.clone(),
                page_size,
                page_token,
                archived,
            };
            async move {
                let req = kernel.grpc().identity_request(request, None)?;
                let resp = client
                    .list_threads(req)
                    .await
                    .map_err(|s| format_grpc_status(&s))?
                    .into_inner();
                tokio::task::spawn_blocking(move || {
                    let bindings = db
                        .load_kernel_thread_bindings(
                            resp.threads.iter().map(|t| t.thread_id.as_str()),
                        )
                        .map_err(|e| format!("读取线程分类绑定失败：{e:#}"))?;
                    let threads = resp
                        .threads
                        .into_iter()
                        .map(|raw| {
                            let binding = bindings.get(&raw.thread_id);
                            map_thread_summary(raw, binding)
                        })
                        .collect();
                    Ok(KernelThreadListPage {
                        threads,
                        next_page_token: resp.next_page_token,
                        archived: resp.archived,
                    })
                })
                .await
                .map_err(|e| format!("读取线程分类绑定任务失败：{e}"))?
            }
        })
        .await
    }

    async fn collect<F, Fut>(
        &self,
        page_size: u32,
        mut token: String,
        mut fetch: F,
    ) -> Result<KernelThreadListPage, String>
    where
        F: FnMut(u32, String) -> Fut,
        Fut: std::future::Future<Output = Result<KernelThreadListPage, String>>,
    {
        let limit = page_size.clamp(1, 200);
        let mut threads = Vec::new();
        let mut seen = HashSet::new();
        loop {
            if !seen.insert(token.clone()) {
                return Err("内核返回重复的线程分页游标".to_string());
            }
            // 列表严格按剩余容量取，以免跨页遗漏。搜索不返回游标，可一次读取整页。
            let remaining = limit - threads.len() as u32;
            let batch = if self.needle.is_some() {
                200
            } else {
                remaining
            };
            let page = fetch(batch, token).await?;
            threads.extend(
                page.threads
                    .into_iter()
                    .filter(|t| self.matches(t))
                    .take(remaining as usize),
            );
            token = page.next_page_token;
            if token.is_empty() || threads.len() == limit as usize {
                threads.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
                return Ok(KernelThreadListPage {
                    threads,
                    next_page_token: token,
                    archived: page.archived,
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::future::ready;

    fn chats() -> ThreadFilter {
        ThreadFilter {
            kind: Some("chat".to_string()),
            project_path: None,
            project_id: None,
            category_id: None,
            archived: Some(false),
            needle: None,
        }
    }

    fn page(messages: &[(&str, Option<&str>)], next: &str) -> KernelThreadListPage {
        let threads = messages
            .iter()
            .map(|(title, project)| {
                map_thread_summary(
                    ThreadSummary {
                        first_user_message: Some(title.to_string()),
                        project_id: project.map(str::to_owned),
                        ..Default::default()
                    },
                    None,
                )
            })
            .collect();
        KernelThreadListPage {
            threads,
            next_page_token: next.into(),
            archived: Some(false),
        }
    }

    #[tokio::test]
    async fn filtered_pages_do_not_drop_the_resume_token() {
        let rows = chats()
            .collect(2, "a".into(), |size, next| {
                ready(Ok(match (size, next.as_str()) {
                    (2, "a") => page(&[("项目", Some("p"))], "b"),
                    (2, "b") => page(&[("项目", Some("p")), ("甲", None)], "c"),
                    (1, "c") => page(&[("乙", None)], "d"),
                    _ => panic!("错误的取页参数"),
                }))
            })
            .await
            .unwrap();
        assert_eq!(rows.threads.len(), 2);
        assert_eq!(rows.threads[1].title, "乙");
        assert_eq!(rows.next_page_token, "d");
    }

    #[tokio::test]
    async fn search_reaches_later_pages_and_rejects_repeated_tokens() {
        let mut search = chats();
        search.needle = Some("only".to_string());
        let rows = search
            .collect(200, String::new(), |_, token| {
                ready(Ok(if token.is_empty() {
                    page(&[("项目", Some("p")); 200], "older")
                } else {
                    page(&[("历史消息\nONLY", None)], "")
                }))
            })
            .await
            .unwrap();
        assert_eq!(rows.threads[0].title, "历史消息");
        assert!(search
            .collect(10, "x".into(), |_, _| ready(Ok(page(&[], "x"))))
            .await
            .is_err());
    }
}
