use super::*;

pub(super) async fn run_python_agent(
    db: DispatcherDb,
    root_dir: PathBuf,
    mut record: PythonCodeRunRecord,
    stop_rx: watch::Receiver<bool>,
    app: AppHandle,
) -> Result<()> {
    let result = run_python_agent_inner(&db, &root_dir, &mut record, stop_rx.clone(), &app).await;
    match result {
        Ok(()) => {}
        Err(error) => {
            let error = format!("{error:#}");
            record.status = if cancellation_requested(&stop_rx) {
                "stopped".to_string()
            } else {
                "failed".to_string()
            };
            record.error_reason = Some(error.clone());
            record.updated_at = Utc::now().to_rfc3339();
            if persist_existing_run_record(&db, &record).await? {
                emit_run_event(
                    &app,
                    &record,
                    if record.status == "stopped" {
                        "stopped"
                    } else {
                        "failed"
                    },
                    json!({ "error": error, "record": record.clone() }),
                );
            }
        }
    }
    Ok(())
}

async fn run_python_agent_inner(
    db: &DispatcherDb,
    root_dir: &Path,
    record: &mut PythonCodeRunRecord,
    mut stop_rx: watch::Receiver<bool>,
    app: &AppHandle,
) -> Result<()> {
    let (spec, chat_workspace) = {
        let db = db.clone();
        let root_dir = root_dir.to_path_buf();
        let workspace_id = record.workspace_id.clone();
        tokio::task::spawn_blocking(move || -> Result<_> {
            let spec = resolve_summary_spec(&db)?;
            let chat_workspace = workspace::resolve_chat_workspace(&db, &root_dir, &workspace_id)?;
            Ok((spec, chat_workspace))
        })
        .await
        .map_err(|error| anyhow!("spawn_blocking 失败: {error}"))??
    };
    let _workspace_lease =
        workspace::acquire_chat_workspace(chat_workspace.as_ref(), stop_rx.clone()).await?;
    let paths = {
        let root_dir = root_dir.to_path_buf();
        let db = db.clone();
        let record = record.clone();
        let chat_workspace = chat_workspace.clone();
        tokio::task::spawn_blocking(move || {
            workspace::prepare_current_run_paths(&db, &root_dir, &record, chat_workspace.as_ref())
        })
        .await
        .context("准备 Python 运行目录任务失败")??
    };
    ensure_uv_available(&paths, &mut stop_rx).await?;
    ensure_venv(&paths, &mut stop_rx).await?;
    tokio::fs::write(&paths.main_py, &record.code)
        .await
        .with_context(|| format!("write {}", paths.main_py.display()))?;

    let event_ctx = PythonRunEventCtx {
        run_id: record.run_id.clone(),
        workspace_id: record.workspace_id.clone(),
        message_id: record.message_id.clone(),
        code_block_index: record.code_block_index,
    };
    let first = run_python_file_streaming(&paths, &mut stop_rx, app, &event_ctx).await?;
    apply_python_output(record, &first);
    persist_and_emit(
        db,
        app,
        record,
        "output",
        json!({ "stdout": record.stdout.clone(), "stderr": record.stderr.clone() }),
    )
    .await?;

    if first.cancelled {
        mark_stopped(db, app, record).await?;
        return Ok(());
    }

    if command_succeeded(&first) {
        record.explanation_markdown = explain_result(&spec, record, None).await?;
        record.status = "done".to_string();
    } else {
        record.status = "failed".to_string();
        record.error_reason = Some(first_non_empty(&record.stderr, "代码执行失败"));
        record.explanation_markdown = explain_result(
            &spec,
            record,
            Some("代码执行失败，请解释错误原因和修复建议。（多轮自动修复 agent 已下线）"),
        )
        .await?;
    }
    record.updated_at = Utc::now().to_rfc3339();
    update_run_record(db, record).await?;
    emit_run_event(app, record, "final", json!({ "record": record.clone() }));
    Ok(())
}
