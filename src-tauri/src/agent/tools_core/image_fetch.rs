//! `fetch_image` 的 HTTP 流式下载与图片魔数校验（不信任 Content-Type / URL 后缀）。

use std::io::Cursor;
use std::time::Duration;

use futures::StreamExt;
use tokio::sync::watch;

use crate::shared::cancel::wait_for_cancel as cancellation;

const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

pub(crate) struct FetchedBytes {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
}

pub(crate) async fn fetch_and_sniff(
    url: &str,
    timeout_secs: u64,
    cancel_rx: Option<watch::Receiver<bool>>,
) -> Result<FetchedBytes, String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("错误：仅支持 http/https 图片 URL".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("错误：构建 HTTP 客户端失败：{e}"))?;
    let response = tokio::select! {
        biased;
        _ = cancellation(cancel_rx.clone()) => return Err("错误：下载图片已取消".to_string()),
        result = client.get(url).send() => result.map_err(|e| format!("错误：下载图片失败：{e}"))?,
    }
    .error_for_status()
    .map_err(|e| format!("错误：下载图片失败：{e}"))?;

    let mut bytes = Vec::new();
    let mut received: u64 = 0;
    let mut stream = response.bytes_stream();
    while let Some(next) = tokio::select! {
        biased;
        _ = cancellation(cancel_rx.clone()) => return Err("错误：下载图片已取消".to_string()),
        next = stream.next() => next,
    } {
        let chunk = next.map_err(|e| format!("错误：下载图片失败：{e}"))?;
        received = received.saturating_add(chunk.len() as u64);
        if received > MAX_IMAGE_BYTES {
            return Err(format!(
                "错误：图片超过 {} MB 限制，已终止下载",
                MAX_IMAGE_BYTES / 1024 / 1024
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    if received == 0 {
        return Err("错误：下载到的图片内容为空".to_string());
    }

    let mime = sniff_image_mime(&bytes).ok_or_else(|| {
        format!(
            "错误：下载内容不是有效图片（魔数校验失败，前 8 字节为 {}，仅支持 png/jpg/webp/gif）",
            magic_prefix_preview(&bytes)
        )
    })?;
    Ok(FetchedBytes { bytes, mime })
}

fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    let reader = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    match reader.format()? {
        image::ImageFormat::Png => Some("image/png"),
        image::ImageFormat::Jpeg => Some("image/jpeg"),
        image::ImageFormat::WebP => Some("image/webp"),
        image::ImageFormat::Gif => Some("image/gif"),
        _ => None,
    }
}

fn magic_prefix_preview(bytes: &[u8]) -> String {
    bytes
        .iter()
        .take(8)
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniffs_real_png_and_rejects_html() {
        let png_header = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR";
        assert_eq!(sniff_image_mime(png_header), Some("image/png"));
        assert_eq!(sniff_image_mime(b"<html>not an image</html>"), None);
        assert!(magic_prefix_preview(b"abc").contains("61"));
    }
}
