//! `tnbs-agent serve` 子进程托管器（参考 `rust-intro/ui/electron/kernel-process.cjs` 与文档 §8 / §11）。
//!
//! 生命周期约定：
//! - 启动参数：`tnbs-agent serve --data-root <DIR> --listen 127.0.0.1:<PORT> --owner-pid <PID>`
//! - `tnbs-parent-death-supervisor` 与 `tnbs-agent` 置于同一目录（`resources/kernel/`）
//! - 探活：先等待本机回环 TCP 端口可连接，再发 `GetServerInfo` unary RPC，避免 tonic 连接进入长退避

use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use anyhow::{anyhow, Context, Result};
use tokio::net::TcpStream;
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

use super::client::KernelGrpcClient;
use super::types::KernelServerInfo;

const STARTUP_TIMEOUT: Duration = Duration::from_secs(20);
const PROBE_INTERVAL: Duration = Duration::from_millis(60);
const FALLBACK_LOCAL_REPO_BIN: &str =
    "/Users/jk/work/rust/agent_core_cli/rust-intro/target/release/tnbs-agent";

struct ManagedChild {
    child: Child,
    pid: Option<u32>,
    endpoint: String,
    executable_path: PathBuf,
    server_info: Option<KernelServerInfo>,
}

pub struct KernelProcessManager {
    data_root: PathBuf,
    candidate_bins: Vec<PathBuf>,
    inner: Mutex<Option<ManagedChild>>,
    last_error: Mutex<Option<String>>,
}

impl KernelProcessManager {
    pub fn new(app_root: &Path, resource_dir: Option<PathBuf>) -> Self {
        let data_root = app_root.join("kernel-data");
        let mut candidate_bins = Vec::new();
        if let Ok(env_bin) = std::env::var("JK_TNBS_KERNEL_BIN") {
            let trimmed = env_bin.trim();
            if !trimmed.is_empty() {
                candidate_bins.push(PathBuf::from(trimmed));
            }
        }
        if let Some(res) = resource_dir {
            candidate_bins.push(res.join("kernel").join("tnbs-agent"));
        }
        // 开发态工作区路径
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        candidate_bins.push(
            manifest_dir
                .join("resources")
                .join("kernel")
                .join("tnbs-agent"),
        );
        candidate_bins.push(PathBuf::from(FALLBACK_LOCAL_REPO_BIN));

        Self {
            data_root,
            candidate_bins,
            inner: Mutex::new(None),
            last_error: Mutex::new(None),
        }
    }

    pub fn data_root(&self) -> &Path {
        &self.data_root
    }

    pub fn resolve_executable(&self) -> Result<PathBuf> {
        for candidate in &self.candidate_bins {
            if candidate.is_file() {
                return candidate.canonicalize().or_else(|_| Ok(candidate.clone()));
            }
        }
        let searched = self
            .candidate_bins
            .iter()
            .map(|p| p.display().to_string())
            .collect::<Vec<_>>()
            .join(", ");
        Err(anyhow!(
            "未找到 tnbs-agent 内核可执行文件（已查找：{searched}）。请先运行 `pnpm kernel:sync` 或 `./install-app.sh`。"
        ))
    }

    /// 确保内核进程存活且已通过 `GetServerInfo` 探活，返回 `(endpoint, KernelServerInfo)`。
    pub async fn ensure_started(&self) -> Result<(String, KernelServerInfo)> {
        let mut guard = self.inner.lock().await;
        if let Some(existing) = guard.as_mut() {
            match existing.child.try_wait() {
                Ok(None) => {
                    if let Some(info) = existing.server_info.clone() {
                        return Ok((existing.endpoint.clone(), info));
                    }
                }
                Ok(Some(_)) | Err(_) => {
                    *guard = None;
                }
            }
        }

        let started = self.spawn_and_probe().await;
        match started {
            Ok(managed) => {
                let endpoint = managed.endpoint.clone();
                let info = managed
                    .server_info
                    .clone()
                    .unwrap_or_else(|| KernelServerInfo {
                        server_version: String::new(),
                        protocol_version: "v2".to_string(),
                        capabilities: Vec::new(),
                    });
                *self.last_error.lock().await = None;
                *guard = Some(managed);
                Ok((endpoint, info))
            }
            Err(err) => {
                *self.last_error.lock().await = Some(format!("{err:#}"));
                Err(err)
            }
        }
    }

    pub async fn restart(&self) -> Result<(String, KernelServerInfo)> {
        self.stop().await;
        self.ensure_started().await
    }

    pub async fn stop(&self) {
        let mut guard = self.inner.lock().await;
        if let Some(mut managed) = guard.take() {
            let _ = managed.child.start_kill();
            let _ = tokio::time::timeout(Duration::from_secs(3), managed.child.wait()).await;
        }
    }

    pub async fn snapshot(
        &self,
    ) -> (
        bool,
        Option<u32>,
        String,
        String,
        Option<KernelServerInfo>,
        Option<String>,
    ) {
        let mut guard = self.inner.lock().await;
        let last_err = self.last_error.lock().await.clone();
        if let Some(existing) = guard.as_mut() {
            if let Ok(None) = existing.child.try_wait() {
                return (
                    true,
                    existing.pid,
                    existing.endpoint.clone(),
                    existing.executable_path.display().to_string(),
                    existing.server_info.clone(),
                    last_err,
                );
            }
            *guard = None;
        }
        let exe = self
            .resolve_executable()
            .map(|p| p.display().to_string())
            .unwrap_or_default();
        (false, None, String::new(), exe, None, last_err)
    }

    async fn spawn_and_probe(&self) -> Result<ManagedChild> {
        let executable_path = self.resolve_executable()?;
        let data_root = self.data_root.clone();
        tokio::task::spawn_blocking(move || -> Result<()> {
            std::fs::create_dir_all(&data_root)
                .with_context(|| format!("创建内核数据目录失败：{}", data_root.display()))?;
            // 普通聊天分类允许绑定共享工程目录（可能位于会话 cwd 之外），
            // 在全局 config.toml 默认关闭 OS 级只读沙箱以兼容跨目录成果写入，不覆盖用户已有配置。
            let config_file = data_root.join("config.toml");
            if !config_file.exists() {
                std::fs::write(
                    &config_file,
                    "# JKCodingAgent 托管内核默认配置\n[agent.security]\nenforce_os_readonly = false\n",
                )
                .with_context(|| format!("写入内核默认配置失败：{}", config_file.display()))?;
            }
            Ok(())
        })
        .await
        .context("初始化内核数据目录任务失败")??;

        let port = pick_ephemeral_port()?;
        let endpoint = format!("127.0.0.1:{port}");
        let owner_pid = std::process::id().to_string();

        let mut cmd = Command::new(&executable_path);
        cmd.arg("serve")
            .arg("--data-root")
            .arg(&self.data_root)
            .arg("--listen")
            .arg(&endpoint)
            .arg("--owner-pid")
            .arg(&owner_pid)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let mut child = cmd
            .spawn()
            .with_context(|| format!("拉起 tnbs-agent 内核失败：{}", executable_path.display()))?;
        let pid = child.id();

        let deadline = Instant::now() + STARTUP_TIMEOUT;
        let mut last_probe_err = String::new();
        loop {
            if let Some(status) = child.try_wait().context("检查内核子进程状态失败")? {
                return Err(anyhow!(
                    "tnbs-agent 内核在探活完成前退出（status={status}）"
                ));
            }
            if TcpStream::connect(&endpoint).await.is_ok() {
                match KernelGrpcClient::probe_server_info(&endpoint).await {
                    Ok(info) => {
                        return Ok(ManagedChild {
                            child,
                            pid,
                            endpoint,
                            executable_path,
                            server_info: Some(info),
                        });
                    }
                    Err(err) => {
                        last_probe_err = err;
                    }
                }
            }
            if Instant::now() >= deadline {
                let _ = child.start_kill();
                return Err(anyhow!(
                    "tnbs-agent 内核启动探活超时（endpoint={endpoint}）：{last_probe_err}"
                ));
            }
            tokio::time::sleep(PROBE_INTERVAL).await;
        }
    }
}

fn pick_ephemeral_port() -> Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0").context("分配本机回环空闲端口失败")?;
    let port = listener
        .local_addr()
        .context("读取空闲端口地址失败")?
        .port();
    Ok(port)
}
