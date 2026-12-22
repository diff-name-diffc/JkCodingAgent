//! 整批登记后再启动 owned worker，同步执行并结算终态；协调器经批次屏障吸收。
use super::*;

impl TaskScheduler {
    /// 同步批次屏障：worker 仍并行执行，但所有 worker 结算后才交回模型决策权。
    /// 正常等待不设额外的批次超时；单工具超时、排队上限与运行取消仍在原路径生效。
    pub(crate) async fn wait_for_batch(&mut self, ids: &[String]) -> Result<()> {
        self.runtime.phase("executing");
        let mut failure = None;
        while let Some(job) = self.jobs.join_next().await {
            match job {
                Ok(Ok(event)) => {
                    if let Err(error) = self.absorb(event).await {
                        failure.get_or_insert(error);
                    }
                }
                Ok(Err(error)) => {
                    failure.get_or_insert(error);
                }
                Err(error) => {
                    failure.get_or_insert_with(|| error.into());
                }
            }
        }

        // worker panic / 结算异常不能留下无终态的调用：补齐明确的内部错误终态，
        // 保证 assistant 本批 tool_calls 全部获得最终应答。
        let detail = failure
            .as_ref()
            .map(|error| format!("：{error:#}"))
            .unwrap_or_default();
        let text = format!("错误：工具 worker 未产生结算结果{detail}");
        if let Err(error) = self
            .backfill_missing(ids, "internal_error", "internal_error", true, &text)
            .await
        {
            failure.get_or_insert(error);
        }
        if let Some(error) = failure {
            return Err(error);
        }
        Ok(())
    }

    /// 为缺失结算的调用补齐明确终态（worker panic / 强制收口兜底）。
    /// settle 幂等：已有终态的调用直接返回原事件，不产生重复结算。
    pub(super) async fn backfill_missing(
        &mut self,
        ids: &[String],
        status: &str,
        error_kind: &str,
        fatal: bool,
        text: &str,
    ) -> Result<()> {
        for id in ids {
            if self
                .ready
                .values()
                .any(|completion| completion.tool_run_id == *id)
            {
                continue;
            }
            let Some(call) = self.calls.get(id) else {
                anyhow::bail!("工具批次缺少调用身份：{id}");
            };
            let draft = CompletionDraft {
                tool_run_id: id.clone(),
                status: status.into(),
                error_kind: Some(error_kind.into()),
                fatal,
                retryable: false,
                display_content: text.to_string(),
                context_payload: text.to_string(),
                result_mode: "raw".into(),
                usage_json: None,
                artifact: ToolArtifactDraft::raw_tool_output(&call.function.name, text),
            };
            let db = self.db.clone();
            let event =
                tokio::task::spawn_blocking(move || db.settle_tool_completion(draft)).await??;
            self.absorb(event).await?;
        }
        Ok(())
    }

    pub(crate) async fn enqueue<P: ToolExecutionPolicy + Clone + 'static>(
        &mut self,
        calls: &[ToolCall],
        tools: &[PortableDynamicTool],
        policy: &P,
        result_policies: &[RigToolResultPolicy],
        round: u64,
        anchor: &str,
    ) -> Result<Vec<String>> {
        let mut capacity = tools
            .iter()
            .map(|tool| self.budgets.reserve(is_composite(tool.name())))
            .collect::<Result<Vec<_>>>()?;
        // 参数错误在登记前暴露，不能留下半批已登记任务。准入即产出 effective
        // 参数（默认注入 + 校验），台账与后续 before_call/execute 沿
        // `ToolInvocationContext` 复用同一份，不再重算（裸路径才由策略层回退计算）。
        let prepared = calls
            .iter()
            .zip(tools)
            .map(|(call, tool)| {
                prepare_arguments(
                    tool.name(),
                    &tool.definition().parameters,
                    &call.function.arguments,
                )
                .map_err(|error| super::super::budgets::AdmissionError(error.message))
            })
            .collect::<Result<Vec<_>, _>>()?;
        let root = policy.resource_workspace();
        let filesystem_roots = policy.filesystem_roots().to_vec();
        let claim_inputs = tools
            .iter()
            .cloned()
            .zip(calls.iter().cloned())
            .collect::<Vec<_>>();
        let workspace = self.workspace.clone();
        let declarations = tokio::task::spawn_blocking(move || {
            claim_inputs
                .iter()
                .map(|(tool, call)| {
                    claims(tool, call, &workspace, root.as_deref(), &filesystem_roots)
                })
                .collect::<Vec<_>>()
        })
        .await?;
        let mut declarations = declarations.into_iter();
        let parent = ToolInvocationContext::current();
        let anchor = parent
            .as_ref()
            .map(|p| p.root_request_message_id.clone())
            .unwrap_or_else(|| anchor.into());
        let drafts = calls
            .iter()
            .zip(tools)
            .enumerate()
            .map(|(index, (call, tool))| {
                let definition = tool.definition();
                let spec = ToolSpec::new(
                    tool.name(),
                    &definition.description,
                    definition.parameters.clone(),
                );
                let effective = &prepared[index];
                Ok((
                    NewToolRun {
                        workspace_id: self.workspace.clone(),
                        tool_call_id: call.wire_call_id().to_string(),
                        tool_name: call.function.name.clone(),
                        provider: spec.provider,
                        category: spec.category.as_str().into(),
                        arguments_json: call.function.arguments.to_string(),
                        effective_arguments_json: effective.to_string(),
                        metadata_json: "{}".into(),
                    },
                    ToolRunTraceContext {
                        parent_run_id: parent.as_ref().map(|p| p.task_id.clone()),
                        // 同一父 run 下 sequence 必须唯一（idx_dispatcher_tool_runs_
                        // parent_sequence）。乘数与 RunBudgets 的叶子准入上限
                        // 共用同一常量：单批 calls 超过上限时 `budgets.reserve`
                        // 先失败，走不到这里。
                        sequence: round * super::super::budgets::LEAF_ADMISSION_CAP as u64
                            + index as u64,
                        ..policy.registration_trace()
                    },
                ))
            })
            .collect::<Result<Vec<_>>>()?;
        let (db, run, scope, root_anchor) = (
            self.db.clone(),
            self.run_id.clone(),
            self.scope_id.clone(),
            anchor.clone(),
        );
        let rows = tokio::task::spawn_blocking(move || {
            db.register_tool_task_batch(drafts, &run, &scope, round, &root_anchor)
        })
        .await??;
        let registered = rows
            .into_iter()
            .zip(calls)
            .zip(prepared)
            .map(|((row, call), prepared_arguments)| ToolInvocationContext {
                workspace_id: self.workspace.clone(),
                agent_run_id: self.run_id.clone(),
                task_id: row.id,
                tool_call_id: call.wire_call_id().into(),
                root_request_message_id: anchor.clone(),
                cancel_rx: self.cancel.clone(),
                prepared_arguments: Some(prepared_arguments),
                execution_guard: None,
                deferred_execution: None,
            })
            .collect::<Vec<_>>();
        capacity.reverse();
        let ids = registered.iter().map(|c| c.task_id.clone()).collect();
        for (((mut context, call), tool), result_policy) in registered
            .into_iter()
            .zip(calls)
            .zip(tools)
            .zip(result_policies)
        {
            self.calls.insert(context.task_id.clone(), call.clone());
            let permit = capacity.pop().expect("已为整批预留容量");
            let composite_permit = if is_composite(tool.name()) {
                Some(permit)
            } else {
                self.delivery_permits
                    .insert(context.task_id.clone(), permit);
                None
            };
            let (task_cancel, task_rx) = watch::channel(false);
            let active = Arc::new(std::sync::atomic::AtomicBool::new(false));
            self.controls.insert(
                context.task_id.clone(),
                super::TaskControl {
                    round,
                    cancel_tx: task_cancel.clone(),
                    active: active.clone(),
                },
            );
            let mut root_cancel = context.cancel_rx.clone();
            tokio::spawn(async move {
                loop {
                    if *root_cancel.borrow() || root_cancel.has_changed().is_err() {
                        task_cancel.send_replace(true);
                        break;
                    }
                    tokio::select! { _ = task_cancel.closed() => break, _ = root_cancel.changed() => {} }
                }
            });
            context.cancel_rx = task_rx;
            let (db, call, tool, policy, prepare, summaries) = (
                self.db.clone(),
                call.clone(),
                tool.clone(),
                policy.clone(),
                self.prepare.clone(),
                self.budgets.summaries.clone(),
            );
            let result_policy = *result_policy;
            let events = self.events.clone();
            let run_events = self.run_events.clone();
            let composite = is_composite(tool.name());
            let defer = policy.defer_resource_until_after_review(&tool);
            let declaration = declarations.next().expect("整批资源声明已完成");
            let reservation = if composite || defer {
                None
            } else {
                Some(ResourceArbiter::shared().reserve(declaration.clone()))
            };
            let lease = self.run_lease.clone();
            let runtime = self.runtime.clone();
            self.jobs.spawn(async move {
                let _scope = runtime;
                let _capacity = composite_permit;
                let execution = context.clone().scope(async {
                    update_phase(&db, &context.task_id, "reviewing")
                        .await
                        .map_err(|e| ToolExecutionError::other(e.to_string()).with_code("fatal"))?;
                    let guard = policy.before_call(&tool, &call).await;
                    if let Some(error) = guard.rejection {
                        return Err(error);
                    }
                    // 排队预算从审查完成后起算：通用审查 + 用户确认最长可达
                    // 180s，若从 enqueue 起算，用户确认放行时 deadline 可能已
                    // 过期，工具会在资源空闲的情况下莫名报「排队超时」。
                    let queue_deadline = Instant::now() + Duration::from_secs(60);
                    update_phase(&db, &context.task_id, "queued")
                        .await
                        .map_err(|e| ToolExecutionError::other(e.to_string()).with_code("fatal"))?;
                    let resource = if let Some(reservation) = reservation {
                        Some(
                            reservation
                                .wait(context.cancel_rx.clone(), queue_deadline)
                                .await
                                .map_err(|e| match e {
                                    super::super::resources::AcquireError::Cancelled => {
                                        ToolExecutionError::cancelled(
                                            "错误：工具尚未执行，本轮运行已取消",
                                        )
                                    }
                                    super::super::resources::AcquireError::QueueTimeout { .. } => {
                                        ToolExecutionError::timeout(e.timeout_message())
                                    }
                                })?,
                        )
                    } else {
                        None
                    };
                    let permit = if composite || defer {
                        None
                    } else {
                        let semaphore = super::super::budgets::leaf_execution_limit();
                        Some(tokio::select! {
                            permit = semaphore.acquire_owned() => permit
                                .map_err(|e| ToolExecutionError::other(e.to_string()))?,
                            _ = tokio::time::sleep_until(queue_deadline) => {
                                return Err(ToolExecutionError::timeout("错误：工具执行额度排队超时"));
                            }
                            _ = wait_for_cancel(context.cancel_rx.clone()) => {
                                return Err(ToolExecutionError::cancelled("错误：工具排队期间已取消，未执行"));
                            }
                        })
                    };
                    if *context.cancel_rx.borrow() {
                        return Err(ToolExecutionError::cancelled(
                            "错误：工具尚未执行，本轮调用已取消",
                        ));
                    }
                    if active
                        .compare_exchange(
                            false,
                            true,
                            std::sync::atomic::Ordering::AcqRel,
                            std::sync::atomic::Ordering::Acquire,
                        )
                        .is_err()
                    {
                        return Err(ToolExecutionError::cancelled(
                            "错误：同批失败，工具尚未执行",
                        ));
                    }
                    let started = db
                        .mark_tool_run_started_async(&context.task_id)
                        .await
                        .map_err(|e| {
                            ToolExecutionError::other(e.to_string()).with_code("fatal")
                        })?;
                    // 叶子宿主（ToolProgram）注入 `run_events` 时把「已 started」的
                    // 台账行直发前端；主路径 `run_events=None`，记录仍由
                    // `tools/run_record.rs` 经策略的 on_event 发布，行为不变。
                    if let Some(run_events) = &run_events {
                        crate::agent::common::emit(
                            run_events,
                            crate::agent::rig_ext::events::AgentEvent::ToolRunUpdated {
                                run: Box::new(started),
                            },
                        );
                    }
                    update_phase(&db, &context.task_id, "running")
                        .await
                        .map_err(|e| ToolExecutionError::other(e.to_string()).with_code("fatal"))?;
                    crate::agent::common::emit(
                        &events,
                        crate::agent::rig_ext::events::AgentEvent::ToolStarted {
                            task_id: Some(context.task_id.clone()),
                            tool_call_id: call.wire_call_id().into(),
                            name: call.function.name.clone(),
                            arguments: call.function.arguments.to_string(),
                        },
                    );
                    if defer {
                        context.deferred_execution = Some(Arc::new(
                            super::super::invocation::DeferredExecution::new(
                                declaration,
                                lease.clone(),
                            ),
                        ));
                    } else {
                        context.execution_guard = Some(Arc::new(
                            super::super::invocation::ExecutionGuard::new(
                                resource,
                                permit,
                                lease.clone(),
                            ),
                        ));
                    }
                    // 执行前重新 scope：task-local 中的旧克隆尚未包含执行守卫。
                    context.clone().scope(policy.execute(&tool, &call)).await
                });
                let result = std::panic::AssertUnwindSafe(async {
                    match &lease {
                        Some(lease) => lease.scope(execution).await,
                        None => execution.await,
                    }
                })
                .catch_unwind()
                .await;
                let result = result.unwrap_or_else(|_| {
                    Err(ToolExecutionError::other("错误：工具 worker panic").with_code("fatal"))
                });
                let (status, error_kind, fatal, retryable, raw) = match result {
                    Ok(output) => ("succeeded", None, false, false, tool_output_text(&output)),
                    Err(error) => {
                        let (status, kind, fatal) = classify_tool_error(&error);
                        (
                            status,
                            Some(kind.to_string()),
                            fatal,
                            error.retryable() == Some(true),
                            tool_error_text(&error),
                        )
                    }
                };
                update_phase(&db, &context.task_id, "preparing").await?;
                // 摘要额度信号量从不 close（见 loop/budgets.rs），此处不可能拿到关闭错误；
                // 仅保留错误传播，不再挂不可达的上下文案。
                let _summary = summaries.acquire().await?;
                let prepared = prepare(call, raw.clone(), result_policy).await;
                let draft = CompletionDraft {
                    tool_run_id: context.task_id,
                    status: status.into(),
                    error_kind,
                    fatal,
                    retryable,
                    display_content: prepared.display,
                    context_payload: prepared.context,
                    result_mode: prepared.mode,
                    usage_json: prepared
                        .usage
                        .map(|u| serde_json::to_string(&u))
                        .transpose()?,
                    artifact: ToolArtifactDraft::raw_tool_output(tool.name(), &raw),
                };
                let event = tokio::task::spawn_blocking(move || db.settle_tool_completion(draft))
                    .await??;
                Ok(event)
            });
        }
        Ok(ids)
    }
}

async fn wait_for_cancel(mut rx: watch::Receiver<bool>) {
    while !*rx.borrow() {
        if rx.changed().await.is_err() {
            break;
        }
    }
}
