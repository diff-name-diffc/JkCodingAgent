//! 限量流式下载，保存前由 ImageData 统一校验实际内容。

use std::time::Duration;

use futures::StreamExt;
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

pub(super) async fn fetch_image_bytes(url: &str, timeout_secs: u64) -> Result<Vec<u8>, String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("错误：仅支持 http/https 图片 URL".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("错误：构建 HTTP 客户端失败：{e}"))?;
    let response = client
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|e| format!("错误：下载图片失败：{}", e.without_url()))?;

    let mut bytes = Vec::new();
    let mut received: u64 = 0;
    let mut stream = response.bytes_stream();
    while let Some(next) = stream.next().await {
        let chunk = next.map_err(|e| format!("错误：下载图片失败：{}", e.without_url()))?;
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

    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn download_rejects_http_errors_without_echoing_signed_urls() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let url = format!(
            "http://{}/file?token=dummy-secret",
            listener.local_addr().expect("addr")
        );
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.expect("client");
            let mut buf = [0; 1024];
            assert!(stream.read(&mut buf).await.expect("request") > 0);
            stream
                .write_all(
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .await
                .expect("reply");
        });
        let err = fetch_image_bytes(&url, 3).await.expect_err("404");
        assert!(err.contains("404"));
        assert!(!err.contains("dummy-secret"));
    }
}
