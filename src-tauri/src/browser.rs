use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

mod cleanup;
mod paths;
mod preview;
mod process;
mod profile;
mod runtime;
mod session;
#[cfg(test)]
mod tests;
mod url;

use profile::{import_chrome_profile_blocking, load_launch_options};
pub(crate) use url::normalize_browser_url;

pub(super) const VIEWPORT_WIDTH: u32 = 1280;
pub(super) const VIEWPORT_HEIGHT: u32 = 800;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStatus {
    pub session_id: String,
    pub state: String,
    pub url: Option<String>,
    pub message: Option<String>,
}

#[derive(Default)]
pub struct BrowserManager {
    sessions: Arc<Mutex<HashMap<String, Arc<session::Session>>>>,
}

impl Drop for BrowserManager {
    fn drop(&mut self) {
        let sessions = self.sessions.lock().values().cloned().collect::<Vec<_>>();
        for session in sessions {
            if let Some(process) = session.process() {
                process.abort("应用退出，浏览器服务已终止");
            }
        }
    }
}

#[derive(Debug)]
struct BrowserLaunchOptions {
    user_data_dir: PathBuf,
    profile_directory: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserProfileImportResult {
    profile_name: String,
    target_path: String,
}

pub(crate) mod commands;
