use crate::agent::DispatcherState;
use crate::{
    agent, architecture_canvas, browser, chat_images, mcp, platform, project, python_runner, scm,
    shared::TaskManager, ssh_tool, task_runtime, workspace,
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

fn build_task_manager() -> TaskManager {
    TaskManager::default()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(move |app| {
            // G11-02：DispatcherState 构造移出主线程同步路径——DB 打开/迁移、
            // 中断运行恢复、子智能体配置加载等阻塞 I/O 全部在 spawn_blocking
            // 中进行，这里只等待异步构造结果。失败时给出可读错误对话框并退出，
            // 而不是裸 panic 导致无法启动且无任何提示。
            let dispatcher_state = tauri::async_runtime::block_on(DispatcherState::new());
            let dispatcher_state = match dispatcher_state {
                Ok(state) => state,
                Err(error) => {
                    let message = format!("初始化智能体核心状态失败：{error:#}");
                    eprintln!("{message}");
                    app.dialog()
                        .message(message)
                        .title("JKCodingAgent 启动失败")
                        .blocking_show();
                    return Err("初始化智能体核心状态失败".into());
                }
            };
            // SSH 管理器由 DispatcherState 内部基于共享 DB 连接池创建，
            // 这里把同一实例注册给 Tauri 命令层（Clone 共享底层 Arc 与连接池）。
            app.manage(dispatcher_state.ssh_manager());
            // MCP 注册表由 DispatcherState 内部基于共享 DB 构造，
            // 这里把同一实例注册给 Tauri 命令层（Clone 共享底层缓存与连接池）。
            app.manage(dispatcher_state.mcp_registry());
            app.manage(dispatcher_state);

            // 后台预热 login shell 环境，避免第一次启动任务时阻塞
            std::thread::spawn(|| {
                platform::get_login_shell_path();
            });

            Ok(())
        })
        .manage(build_task_manager())
        .manage(browser::BrowserManager::default())
        .manage(python_runner::PythonRunnerState::default())
        .manage(workspace::RopeManager::new())
        // 聊天图片唯一服务出口：`chat-image://{image_id}` 自定义协议，
        // <img src> 直接引用，前端不再有 invoke resolve 两阶段渲染。
        .register_asynchronous_uri_scheme_protocol(
            "chat-image",
            chat_images::handle_chat_image_scheme,
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            task_runtime::pty::send_input,
            task_runtime::pty::resize_pty,
            task_runtime::pty::open_shell,
            task_runtime::pty::kill_shell,
            browser::commands::browser_start,
            browser::commands::browser_import_chrome_profile,
            browser::commands::browser_list_chrome_profile_candidates,
            browser::commands::browser_stop,
            browser::commands::browser_preview_set,
            browser::commands::browser_cancel_exploration,
            python_runner::commands::python_runner_list_results,
            python_runner::commands::python_runner_start,
            python_runner::commands::python_runner_stop,
            python_runner::commands::python_runner_clear_result,
            browser::commands::browser_click_at,
            browser::commands::browser_go_back,
            browser::commands::browser_navigate,
            browser::commands::browser_reload,
            browser::commands::browser_get_status,
            chat_images::save_chat_image,
            chat_images::chat_images_validate,
            workspace::fs::read_dir_entries,
            workspace::fs::read_file_content,
            workspace::fs::read_image_preview,
            workspace::fs::write_file_content,
            workspace::fs::move_fs_entry,
            workspace::fs::delete_fs_entry,
            workspace::fs::get_file_meta,
            workspace::fs::copy_fs_entry,
            platform::clipboard_files::clipboard_write_files,
            platform::clipboard_files::clipboard_read_files,
            workspace::rope::rope_open,
            workspace::rope::rope_read_lines,
            workspace::rope::rope_close,
            scm::git::commit_message::generate_commit_message,
            scm::git::queries::git_status,
            scm::git::queries::git_list_branches,
            scm::git::mutations::git_create_branch,
            scm::git::mutations::git_checkout_branch,
            scm::git::queries::git_log,
            scm::git::queries::git_commit_detail,
            scm::git::diffs::git_diff,
            scm::git::mutations::git_stage,
            scm::git::mutations::git_commit,
            scm::git::mutations::git_push,
            scm::git::mutations::git_pull,
            scm::git::queries::git_remote_counts,
            project::config::init_project_config,
            mcp::commands::mcp_status,
            mcp::commands::mcp_project_set_server_enabled,
            mcp::commands::mcp_global_config_get,
            mcp::commands::mcp_global_config_save,
            ssh_tool::commands::ssh_tool_load_settings,
            ssh_tool::commands::ssh_tool_save_config,
            ssh_tool::commands::ssh_tool_test_server_config,
            ssh_tool::commands::ssh_tool_get_memo,
            ssh_tool::commands::ssh_tool_save_memo,
            ssh_tool::config_import::ssh_tool_import_ssh_config,
            project::storage::load_projects,
            project::storage::save_projects,
            project::storage::project_delete,
            agent::commands::run_commands::dispatcher_send_project_agent_message,
            agent::commands::run_commands::dispatcher_send_chat_agent_message,
            agent::commands::architecture_commands::dispatcher_send_architecture_agent_message,
            agent::commands::architecture_commands::architecture_run_complete,
            agent::commands::architecture_commands::architecture_run_claim,
            architecture_canvas::architecture_canvas_list,
            architecture_canvas::architecture_canvas_load,
            architecture_canvas::architecture_canvas_save,
            architecture_canvas::architecture_canvas_delete,
            architecture_canvas::architecture_canvas_rename,
            architecture_canvas::architecture_canvas_reveal_path,
            agent::commands::confirm_commands::tool_confirm_resolve,
            agent::commands::message_commands::dispatcher_list_messages,
            agent::commands::message_commands::dispatcher_get_tool_run_tree,
            agent::commands::message_commands::dispatcher_get_session_token_usage,
            agent::commands::message_commands::dispatcher_clear_messages,
            agent::commands::message_commands::dispatcher_truncate_messages_from,
            agent::commands::message_commands::dispatcher_get_tool_artifact,
            agent::commands::chat_uploads::chat_upload_file,
            agent::commands::chat_workspace_commands::chat_workspace_overview,
            agent::commands::session_commands::chat_list_sessions,
            agent::commands::session_commands::session_create,
            agent::commands::session_commands::session_delete,
            agent::commands::session_commands::chat_set_session_category,
            agent::commands::session_commands::project_list_sessions,
            agent::commands::session_commands::session_search_keywords,
            agent::commands::category_commands::chat_list_categories,
            agent::commands::category_commands::chat_create_category,
            agent::commands::category_commands::chat_update_category,
            agent::commands::category_commands::chat_delete_category,
            agent::commands::settings_commands::aha_get_settings_v2,
            agent::commands::settings_commands::aha_save_settings_v2,
            agent::commands::category_commands::aha_get_chat_category_agent_configs,
            agent::commands::category_commands::aha_save_chat_category_agent_configs,
            agent::commands::settings_commands::aha_list_agent_tools,
            agent::commands::model_commands::dispatcher_fetch_models,
            agent::commands::model_commands::dispatcher_test_model,
            agent::commands::run_commands::dispatcher_stop_run,
            agent::commands::run_commands::dispatcher_active_runs,
            agent::commands::run_commands::dispatcher_runtime_snapshot,
            agent::sub_agent::commands::sub_agent_list,
            agent::sub_agent::commands::sub_agent_create,
            agent::sub_agent::commands::sub_agent_update,
            agent::sub_agent::commands::sub_agent_delete,
            agent::sub_agent::commands::sub_agent_seed_browser,
            agent::sub_agent::commands::sub_agent_list_tools,
            agent::sub_agent::commands::sub_agent_set_global_enabled,
            agent::sub_agent::commands::sub_agent_get_run_trace,
            agent::workflow::commands::workflow_plan_get,
            agent::workflow::commands::workflow_plan_latest_for_session,
            agent::workflow::commands::workflow_plan_list_for_session,
            agent::workflow::commands::workflow_plan_update,
            agent::workflow::commands::workflow_harness_catalog_get,
            agent::workflow::commands::workflow_run_get,
            agent::workflow::commands::workflow_run_reverify,
            agent::workflow::commands::workflow_run_start,
            agent::workflow::commands::workflow_run_cancel,
            agent::workflow::commands::workflow_run_resume,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app_handle, _event| {});
}
