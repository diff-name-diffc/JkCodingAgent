//! `tnbs.agent.v1.TnbsAgent` gRPC 客户端封装（身份头、追踪头与模型路由头注入）。
//!
//! - 接收上限调至 64 MiB，发送上限 16 MiB
//! - 统一注入 `x-tnbs-app-id` 与 `x-tnbs-instance-id`
//! - 模型 RPC（`SubmitTurn` / `ContinueTurn` / `CompactThread`）强制注入四元组追踪头与 `authorization` / `x-tnbs-gateway-url`

use std::time::Duration;

use tonic::metadata::{Ascii, MetadataMap, MetadataValue};
use tonic::transport::{Channel, Endpoint};
use tonic::{Code, Request, Status};

use super::proto::v1::tnbs_agent_client::TnbsAgentClient;
use super::proto::v1::*;
use super::types::{map_server_info, map_thread_page, KernelServerInfo, KernelThreadDetail};

pub const MAX_DECODE_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_ENCODE_BYTES: usize = 16 * 1024 * 1024;
pub const APP_ID: &str = "jkcodingagent.desktop";
pub const CLIENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone)]
pub struct ModelRouteAuth {
    pub api_key: String,
    pub gateway_url: String,
    pub project_id: String,
}

#[derive(Clone)]
pub struct KernelGrpcClient {
    instance_id: String,
}

impl KernelGrpcClient {
    pub fn new(instance_id: String) -> Self {
        Self { instance_id }
    }

    pub fn instance_id(&self) -> &str {
        &self.instance_id
    }

    /// 历史与旧线程的工作目录回填共用分页接口。旧内核不能回退到全量读取。
    pub(super) async fn thread_page(
        &self,
        client: &mut TnbsAgentClient<Channel>,
        thread_id: String,
        page_size: u32,
        page_token: String,
    ) -> Result<KernelThreadDetail, String> {
        let req = self.identity_request(
            GetThreadPageRequest {
                thread_id: thread_id.clone(),
                page_size,
                page_token: page_token.clone(),
            },
            None,
        )?;
        let page = client.get_thread_page(req).await.map_err(|status| {
            if status.code() == Code::Unimplemented {
                "当前 tnbs-agent 不支持历史分页，请更新内核或检查 JK_TNBS_KERNEL_BIN".to_string()
            } else {
                format_grpc_status(&status)
            }
        })?;
        map_thread_page(page.into_inner(), &thread_id, &page_token)
    }

    async fn connect_raw(endpoint: &str) -> Result<TnbsAgentClient<Channel>, String> {
        let uri = if endpoint.starts_with("http://") || endpoint.starts_with("https://") {
            endpoint.to_string()
        } else {
            format!("http://{endpoint}")
        };
        let channel = Endpoint::from_shared(uri.clone())
            .map_err(|e| format!("无效的内核地址 `{uri}`：{e}"))?
            .connect_timeout(Duration::from_secs(4))
            .tcp_keepalive(Some(Duration::from_secs(30)))
            .http2_keep_alive_interval(Duration::from_secs(30))
            .keep_alive_timeout(Duration::from_secs(10))
            .keep_alive_while_idle(true)
            .connect()
            .await
            .map_err(|e| format!("连接 tnbs-agent 内核失败（{uri}）：{e}"))?;

        Ok(TnbsAgentClient::new(channel)
            .max_decoding_message_size(MAX_DECODE_BYTES)
            .max_encoding_message_size(MAX_ENCODE_BYTES))
    }

    pub(super) async fn probe_server_info(
        endpoint: &str,
    ) -> Result<(TnbsAgentClient<Channel>, KernelServerInfo), String> {
        let mut client = Self::connect_raw(endpoint).await?;
        let mut req = Request::new(GetServerInfoRequest {});
        req.set_timeout(Duration::from_secs(4));
        let resp = client
            .get_server_info(req)
            .await
            .map_err(|s| format_grpc_status(&s))?;
        Ok((client, map_server_info(resp.into_inner())))
    }

    /// 构造仅需实例身份（`x-tnbs-app-id` + `x-tnbs-instance-id` + 可选 `x-tnbs-project-id`）的请求。
    pub fn identity_request<T>(
        &self,
        body: T,
        optional_project_id: Option<&str>,
    ) -> Result<Request<T>, String> {
        let mut req = Request::new(body);
        insert_identity_meta(req.metadata_mut(), &self.instance_id)?;
        if let Some(pid) = optional_project_id.map(str::trim).filter(|s| !s.is_empty()) {
            let clean = sanitize_tnbs_token_id(pid);
            insert_ascii(req.metadata_mut(), "x-tnbs-project-id", &clean)?;
        }
        Ok(req)
    }

    /// 构造模型 RPC 请求（身份 + 四元组追踪 + `authorization` + `x-tnbs-gateway-url`）。
    pub fn model_request<T>(&self, body: T, auth: &ModelRouteAuth) -> Result<Request<T>, String> {
        if auth.api_key.trim().is_empty() {
            return Err("模型 API Key 未配置，请先在设置中心配置模型服务凭据".to_string());
        }
        if auth.gateway_url.trim().is_empty() {
            return Err("模型网关 URL 未配置，请先在设置中心配置 API Base URL".to_string());
        }
        let mut req = Request::new(body);
        let meta = req.metadata_mut();
        insert_identity_meta(meta, &self.instance_id)?;
        let project_id = sanitize_tnbs_token_id(&auth.project_id);
        insert_ascii(meta, "x-tnbs-project-id", &project_id)?;
        insert_ascii(meta, "x-tnbs-client-version", CLIENT_VERSION)?;
        // authorization 传纯 API key，不带 `Bearer ` 前缀（内核 gRPC 约定）。
        let key = auth.api_key.trim();
        let raw_key = key.strip_prefix("Bearer ").unwrap_or(key).trim();
        insert_ascii(meta, "authorization", raw_key)?;
        insert_ascii(
            meta,
            "x-tnbs-gateway-url",
            auth.gateway_url.trim().trim_end_matches('/'),
        )?;
        Ok(req)
    }
}

/// 将任意业务 ID 规范化为满足内核 `[A-Za-z0-9._:@-]{1,128}` 约束的合法标识符。
pub fn sanitize_tnbs_token_id(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(128));
    for ch in raw.trim().chars() {
        if out.len() >= 128 {
            break;
        }
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | ':' | '@' | '-') {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() {
        "default".to_string()
    } else {
        out
    }
}

fn insert_identity_meta(meta: &mut MetadataMap, instance_id: &str) -> Result<(), String> {
    insert_ascii(meta, "x-tnbs-app-id", APP_ID)?;
    let clean_inst = sanitize_tnbs_token_id(instance_id);
    insert_ascii(meta, "x-tnbs-instance-id", &clean_inst)?;
    Ok(())
}

fn insert_ascii(meta: &mut MetadataMap, key: &'static str, val: &str) -> Result<(), String> {
    let mut parsed: MetadataValue<Ascii> = val
        .parse()
        .map_err(|e| format!("构造 gRPC metadata `{key}` 失败：{e}"))?;
    parsed.set_sensitive(key == "authorization");
    meta.insert(key, parsed);
    Ok(())
}

pub fn grpc_code_name(code: Code) -> &'static str {
    match code {
        Code::Ok => "OK",
        Code::Cancelled => "CANCELLED",
        Code::Unknown => "UNKNOWN",
        Code::InvalidArgument => "INVALID_ARGUMENT",
        Code::DeadlineExceeded => "DEADLINE_EXCEEDED",
        Code::NotFound => "NOT_FOUND",
        Code::AlreadyExists => "ALREADY_EXISTS",
        Code::PermissionDenied => "PERMISSION_DENIED",
        Code::ResourceExhausted => "RESOURCE_EXHAUSTED",
        Code::FailedPrecondition => "FAILED_PRECONDITION",
        Code::Aborted => "ABORTED",
        Code::OutOfRange => "OUT_OF_RANGE",
        Code::Unimplemented => "UNIMPLEMENTED",
        Code::Internal => "INTERNAL",
        Code::Unavailable => "UNAVAILABLE",
        Code::DataLoss => "DATA_LOSS",
        Code::Unauthenticated => "UNAUTHENTICATED",
    }
}

pub fn format_grpc_status(status: &Status) -> String {
    format!("{}: {}", grpc_code_name(status.code()), status.message())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_token_id_normalizes_and_truncates_to_kernel_charset() {
        assert_eq!(sanitize_tnbs_token_id("  ab.C_1:x@y-z  "), "ab.C_1:x@y-z");
        assert_eq!(sanitize_tnbs_token_id("聊天 / proj#1"), "_____proj_1");
        assert_eq!(sanitize_tnbs_token_id("   "), "default");
        assert_eq!(sanitize_tnbs_token_id(""), "default");
        let long = "a".repeat(300);
        assert_eq!(sanitize_tnbs_token_id(&long).len(), 128);
    }

    #[test]
    fn identity_request_injects_app_instance_and_optional_project() {
        let client = KernelGrpcClient::new("inst 中文 1".to_string());
        let req = client.identity_request("body", Some("proj/1")).unwrap();
        let meta = req.metadata();
        assert_eq!(meta.get("x-tnbs-app-id").unwrap(), APP_ID);
        assert_eq!(meta.get("x-tnbs-instance-id").unwrap(), "inst____1");
        assert_eq!(meta.get("x-tnbs-project-id").unwrap(), "proj_1");

        let blank = client.identity_request("body", Some("  ")).unwrap();
        assert!(blank.metadata().get("x-tnbs-project-id").is_none());
    }

    #[test]
    fn model_request_strips_bearer_and_validates_inputs() {
        let client = KernelGrpcClient::new("inst-1".to_string());
        let missing_key = ModelRouteAuth {
            api_key: "  ".into(),
            gateway_url: "https://gw.example/v1".into(),
            project_id: "p".into(),
        };
        assert!(client.model_request((), &missing_key).is_err());

        let missing_gw = ModelRouteAuth {
            api_key: "sk-1".into(),
            gateway_url: "  ".into(),
            project_id: "p".into(),
        };
        assert!(client.model_request((), &missing_gw).is_err());

        let auth = ModelRouteAuth {
            api_key: "  Bearer sk-secret  ".into(),
            gateway_url: "https://gw.example/v1/".into(),
            project_id: "chat.tech/1".into(),
        };
        let req = client.model_request((), &auth).unwrap();
        let meta = req.metadata();
        assert_eq!(meta.get("authorization").unwrap(), "sk-secret");
        assert!(meta.get("authorization").unwrap().is_sensitive());
        assert_eq!(
            meta.get("x-tnbs-gateway-url").unwrap(),
            "https://gw.example/v1"
        );
        assert_eq!(meta.get("x-tnbs-project-id").unwrap(), "chat.tech_1");
        assert_eq!(meta.get("x-tnbs-app-id").unwrap(), APP_ID);
    }
}
