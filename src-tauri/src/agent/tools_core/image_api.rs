//! DashScope 图片生成、编辑和设置页连通性测试共用的请求协议。

use crate::agent::db::DispatcherModelConfig;
use crate::chat_images::ImageData;
use anyhow::Context;
use serde_json::{json, Value};
use std::time::Duration;

const MAX_FILE_READ_BYTES: usize = 50_000_000;

/// DashScope 多模态生成端点路径（文生图与图片编辑共用）。
const MULTIMODAL_GENERATION_PATH: &str = "/services/aigc/multimodal-generation/generation";

pub(crate) struct ImageResponse {
    pub url: String,
    pub dimensions: Option<(u64, u64)>,
}

/// 请求与下载分开，设置页只检查生成结果，不下载或保存测试图片。
pub(crate) async fn request_image(
    config: &DispatcherModelConfig,
    content: Value,
    parameters: Value,
    timeout_secs: u64,
) -> anyhow::Result<ImageResponse> {
    anyhow::ensure!(
        !config.api_key.trim().is_empty()
            && !config.url.trim().is_empty()
            && !config.model.trim().is_empty(),
        "图片模型未完整配置，请检查模型、地址与 API Key"
    );
    let endpoint = multimodal_generation_endpoint(config.url.trim());
    let response = reqwest::Client::new()
        .post(&endpoint)
        .timeout(Duration::from_secs(timeout_secs))
        .bearer_auth(config.api_key.trim())
        .json(&json!({
            "model": config.model.trim(),
            "input":{"messages":[{"role":"user","content":content}]},
            "parameters": parameters,
        }))
        .send()
        .await
        .context("请求图片模型失败")?;
    let status = response.status();
    let body = response.text().await.context("读取图片模型响应失败")?;
    let preview = || body.chars().take(500).collect::<String>();
    anyhow::ensure!(
        status.is_success(),
        "图片模型 {} 请求失败（HTTP {status}）：{}",
        config.model,
        preview()
    );
    let value: Value = serde_json::from_str(&body)
        .with_context(|| format!("解析图片模型响应失败：{}", preview()))?;
    parse_response(&value)
}

fn parse_response(value: &Value) -> anyhow::Result<ImageResponse> {
    let url = value["output"]["choices"][0]["message"]["content"]
        .as_array()
        .and_then(|items| {
            items
                .iter()
                .find_map(|item| item["image"].as_str().filter(|url| !url.is_empty()))
        })
        .context("无法从模型响应中获取图片 URL")?;
    let usage = &value["usage"];
    Ok(ImageResponse {
        url: url.into(),
        dimensions: usage["width"].as_u64().zip(usage["height"].as_u64()),
    })
}

pub(super) fn generation_parameters(
    size: String,
    style: Option<String>,
    negative: Option<String>,
    seed: Option<u64>,
) -> Value {
    let mut params = json!({
        "n":1, "negative_prompt": negative.unwrap_or_default(),
        "prompt_extend":true, "watermark":false, "size":size
    });
    if let Some(seed) = seed {
        params["seed"] = json!(seed);
    }
    if let Some(style) = style.filter(|s| !s.trim().is_empty()) {
        params["style"] = json!(style);
    }
    params
}

/// 文件大小先预检，实际读取也限额。压缩可能把 PNG 转为 JPEG，以最终内容为准。
pub(super) fn prepare_edit_data_uri(path: &str) -> anyhow::Result<String> {
    use std::io::Read;
    let metadata = std::fs::metadata(path).context("无法读取图片文件信息")?;
    anyhow::ensure!(metadata.is_file(), "图片来源必须是普通文件");
    anyhow::ensure!(
        metadata.len() <= MAX_FILE_READ_BYTES as u64,
        "图片文件过大，最大支持 50 MB"
    );
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take(MAX_FILE_READ_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .context("读取图片文件失败")?;
    anyhow::ensure!(
        bytes.len() <= MAX_FILE_READ_BYTES,
        "图片文件过大，最大支持 50 MB"
    );
    let data = ImageData::prepare(bytes)?;
    let mime = data.mime;
    let encoded = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, data.bytes);
    Ok(format!("data:{mime};base64,{encoded}"))
}

pub(super) fn image_size(width: Option<u32>, height: Option<u32>) -> String {
    format!("{}*{}", width.unwrap_or(1024), height.unwrap_or(1024))
}

/// 规范化图片生成 API 基础地址：
/// - 先剥离 query/fragment（curl 完整 URL 常带 `?api-key=…` 等，不剥离会让
///   后缀匹配失配、拼出带 query 的非法路径）；
/// - 已含完整端点路径（用户把 curl 里的完整 URL 粘进配置）时再剥离路径部分；
/// - 确保包含 `/api/v1` 前缀。
fn resolve_image_api_base(base_url: &str) -> String {
    // 先剥离 query/fragment 再去尾斜杠：`…/api/v1/?key=x` 需要先去掉 query
    // 才能暴露出待去除的尾斜杠。
    let trimmed = base_url.split(['?', '#']).next().unwrap_or(base_url);
    let trimmed = trimmed.trim_end_matches('/');
    let base = trimmed
        .strip_suffix(MULTIMODAL_GENERATION_PATH)
        .map(|base| base.trim_end_matches('/'))
        .unwrap_or(trimmed);
    if base.ends_with("/api/v1") {
        base.to_string()
    } else {
        format!("{base}/api/v1")
    }
}

/// 生成/编辑/连通性测试共用的完整端点 URL（单一构建出处，测试与运行时
/// 不允许各自拼路径导致「测试通过、运行 404」或反之）。
fn multimodal_generation_endpoint(base_url: &str) -> String {
    format!(
        "{base}{MULTIMODAL_GENERATION_PATH}",
        base = resolve_image_api_base(base_url)
    )
}

#[cfg(test)]
mod tests {
    use super::{
        image_size, multimodal_generation_endpoint, prepare_edit_data_uri, resolve_image_api_base,
        MULTIMODAL_GENERATION_PATH,
    };

    #[test]
    fn request_preserves_optional_parameters_and_parses_mixed_content() {
        let mut params = super::generation_parameters("256*512".into(), None, None, None);
        assert!(params.get("style").is_none() && params.get("seed").is_none());
        params = super::generation_parameters(
            "256*512".into(),
            Some("ink".into()),
            Some("text".into()),
            Some(0),
        );
        assert_eq!(params["style"], "ink");
        assert_eq!(params["negative_prompt"], "text");
        assert_eq!(params["seed"], 0);
        let response = super::parse_response(&serde_json::json!({
            "output":{"choices":[{"message":{"content":[{"text":"ok"},{"image":"https://example.test/image"}]}}]},
            "usage":{"width":256,"height":512}
        })).unwrap();
        assert_eq!(response.url, "https://example.test/image");
        assert_eq!(response.dimensions, Some((256, 512)));
        assert!(super::parse_response(&serde_json::json!({})).is_err());
    }

    #[test]
    fn resolve_image_api_base_ensures_api_v1_prefix() {
        assert_eq!(
            resolve_image_api_base("https://dashscope.aliyuncs.com"),
            "https://dashscope.aliyuncs.com/api/v1"
        );
        assert_eq!(
            resolve_image_api_base("https://dashscope.aliyuncs.com/api/v1/"),
            "https://dashscope.aliyuncs.com/api/v1"
        );
        assert_eq!(
            resolve_image_api_base("https://dashscope.aliyuncs.com/api/v1"),
            "https://dashscope.aliyuncs.com/api/v1"
        );
    }

    #[test]
    fn resolve_image_api_base_strips_full_endpoint_path() {
        // 用户直接粘贴 curl 里的完整端点 URL 时，先剥离路径部分再补 /api/v1，
        // 避免二次拼接出「…/generation/api/v1/services/…」的非法路径。
        let full = format!(
            "https://llm-x.cn-beijing.maas.aliyuncs.com/api/v1{MULTIMODAL_GENERATION_PATH}"
        );
        assert_eq!(
            resolve_image_api_base(&full),
            "https://llm-x.cn-beijing.maas.aliyuncs.com/api/v1"
        );
        // 带尾斜杠的完整端点同样归一。
        assert_eq!(
            resolve_image_api_base(&format!("{full}/")),
            "https://llm-x.cn-beijing.maas.aliyuncs.com/api/v1"
        );
    }

    #[test]
    fn resolve_image_api_base_strips_query_and_fragment() {
        // curl 复制的端点常带 query（如 ?api-key=…）或 fragment：先剥离再匹配，
        // 否则后缀失配会拼出「…generation?api-key=…/api/v1/services/…」。
        assert_eq!(
            resolve_image_api_base("https://host.example.com/api/v1/?api-key=k"),
            "https://host.example.com/api/v1"
        );
        assert_eq!(
            resolve_image_api_base("https://host.example.com?api-key=k"),
            "https://host.example.com/api/v1"
        );
        assert_eq!(
            resolve_image_api_base(&format!(
                "https://host.example.com/api/v1{MULTIMODAL_GENERATION_PATH}?api-key=k#frag"
            )),
            "https://host.example.com/api/v1"
        );
    }

    #[test]
    fn multimodal_generation_endpoint_accepts_base_and_full_url() {
        const EXPECTED: &str = "https://llm-x.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation";
        assert_eq!(
            multimodal_generation_endpoint("https://llm-x.cn-beijing.maas.aliyuncs.com"),
            EXPECTED
        );
        assert_eq!(
            multimodal_generation_endpoint("https://llm-x.cn-beijing.maas.aliyuncs.com/api/v1"),
            EXPECTED
        );
        assert_eq!(multimodal_generation_endpoint(EXPECTED), EXPECTED);
    }

    #[test]
    fn image_size_defaults_only_unspecified_dimensions() {
        assert_eq!(image_size(None, None), "1024*1024");
        assert_eq!(image_size(Some(1328), None), "1328*1024");
        assert_eq!(image_size(None, Some(1328)), "1024*1328");
    }

    #[test]
    fn edit_rejects_non_images_and_selects_mime_from_content() {
        let dir = crate::test_util::TempDirGuard::new("edit-media");
        let path = dir.path().join("input.jpg");
        let raw = path.to_str().expect("path");
        std::fs::write(&path, b"ordinary text").unwrap();
        assert!(prepare_edit_data_uri(raw).is_err());
        image::RgbImage::new(2, 3)
            .save_with_format(&path, image::ImageFormat::Png)
            .unwrap();
        assert!(prepare_edit_data_uri(raw)
            .unwrap()
            .starts_with("data:image/png;base64,"));
        std::fs::File::create(&path)
            .unwrap()
            .set_len(50_000_001)
            .unwrap();
        assert!(prepare_edit_data_uri(raw)
            .unwrap_err()
            .to_string()
            .contains("过大"));
    }
}
