use anyhow::Result;
use serde_json::Value;

use super::db::{
    AhaSettingsV2, ChatCategory, ChatCategoryAgentConfig, DispatcherDb, DispatcherModelConfig,
};
use super::state::DispatcherState;
use crate::shared::error::format_anyhow_error;

async fn run_dispatcher_db<T, F>(operation: &'static str, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T> + Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|error| format!("{operation} task failed: {error}"))?
        .map_err(|error| format_anyhow_error(&error))
}

pub(crate) mod category_commands;
pub(crate) mod chat_uploads;
pub(crate) mod chat_workspace_commands;
pub(crate) mod model_commands;
pub(crate) mod settings_commands;
