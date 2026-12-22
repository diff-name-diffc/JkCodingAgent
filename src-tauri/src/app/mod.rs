use crate::agent::DispatcherState;
use crate::{
    agent, architecture_canvas, browser, chat_images, kernel, mcp, platform, project,
    python_runner, scm, shared::TaskManager, ssh_tool, task_runtime, workspace,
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
            // DispatcherState 构造移出主线程同步路径：DB 打开/迁移等阻塞 I/O
            // 全部在 spawn_blocking 中进行，这里只等待异步构造结果。
            // 失败时给出可读错误对话框并退出，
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
            let resource_dir = app.path().resource_dir().ok();
            let kernel_manager = tauri::async_runtime::block_on(kernel::KernelManager::new(
                &dispatcher_state,
                resource_dir,
                app.handle().clone(),
            ));
            let kernel_manager = match kernel_manager {
                Ok(km) => km,
                Err(error) => {
                    let message = format!("初始化 tnbs-agent 内核宿主失败：{error:#}");
                    eprintln!("{message}");
                    app.dialog()
                        .message(message)
                        .title("JKCodingAgent 启动失败")
                        .blocking_show();
                    return Err("初始化 tnbs-agent 内核宿主失败".into());
                }
            };
            // 后台异步预拉起 tnbs-agent serve，不阻塞窗口首帧展示
            let km_bg = kernel_manager.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(err) = km_bg.process().ensure_started().await {
                    eprintln!("[kernel] 后台预启动 tnbs-agent 失败（首次会话将按需重试）：{err:#}");
                }
            });

            app.manage(dispatcher_state.ssh_manager());
            app.manage(dispatcher_state.mcp_registry());
            app.manage(kernel_manager);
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
            architecture_canvas::architecture_canvas_list,
            architecture_canvas::architecture_canvas_load,
            architecture_canvas::architecture_canvas_save,
            architecture_canvas::architecture_canvas_delete,
            architecture_canvas::architecture_canvas_rename,
            architecture_canvas::architecture_canvas_reveal_path,
            agent::commands::chat_uploads::chat_upload_file,
            agent::commands::chat_workspace_commands::chat_workspace_overview,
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
            kernel::commands::kernel_status,
            kernel::commands::kernel_restart,
            kernel::commands::kernel_create_thread,
            kernel::commands::kernel_list_threads,
            kernel::commands::kernel_search_threads,
            kernel::commands::kernel_get_thread,
            kernel::commands::kernel_delete_thread,
            kernel::commands::kernel_set_thread_category,
            kernel::commands::kernel_get_context_report,
            kernel::commands::kernel_read_attachment,
            kernel::commands::kernel_cancel_turn,
            kernel::commands::kernel_steer_turn,
            kernel::commands::kernel_get_thread_inputs,
            kernel::commands::kernel_cancel_pending_input,
            kernel::commands::kernel_get_pending_user_input,
            kernel::commands::kernel_resolve_user_input,
            kernel::commands_stream::kernel_submit_turn,
            kernel::commands_stream::kernel_continue_turn,
            kernel::commands_stream::kernel_compact_thread,
            kernel::commands_stream::kernel_watch_thread,
            kernel::commands_stream::kernel_check_mcp_servers,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                let km = app_handle.state::<kernel::KernelManager>().inner().clone();
                tauri::async_runtime::block_on(km.process().stop());
            }
        });
}
