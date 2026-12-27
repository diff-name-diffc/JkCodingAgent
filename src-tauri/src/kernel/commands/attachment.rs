use base64::Engine;
use tokio_stream::{Stream, StreamExt};

use super::{format_grpc_status, AttachmentChunk};

/// gRPC 解码限制只针对单块。生成 data URL 前还需限制整个附件的累计长度。
pub(super) async fn read_data_url(
    mut stream: impl Stream<Item = Result<AttachmentChunk, tonic::Status>> + Unpin,
    limit: usize,
) -> Result<String, String> {
    let mut bytes = Vec::new();
    let mut mime = None;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|s| format_grpc_status(&s))?;
        if chunk.data.len() > limit - bytes.len() {
            return Err(format!("附件超过预览上限（{limit} 字节）"));
        }
        if !chunk.mime_type.is_empty() {
            if chunk.mime_type.contains([',', '\r', '\n']) {
                return Err("附件 MIME 类型无效".into());
            }
            if mime
                .as_ref()
                .is_some_and(|previous| previous != &chunk.mime_type)
            {
                return Err("附件分块的 MIME 类型不一致".into());
            }
            mime = Some(chunk.mime_type);
        }
        bytes.extend_from_slice(&chunk.data);
    }
    if bytes.is_empty() {
        return Err("内核返回了空附件".into());
    }
    tokio::task::spawn_blocking(move || {
        let mime = mime.as_deref().unwrap_or("application/octet-stream");
        let mut data = format!("data:{mime};base64,");
        base64::engine::general_purpose::STANDARD.encode_string(bytes, &mut data);
        data
    })
    .await
    .map_err(|e| format!("编码附件失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn validates_entire_attachment_and_allows_mime_in_first_chunk_only() {
        let chunks = |second: &str| {
            tokio_stream::iter(["image/png", second].map(|mime| {
                Ok(AttachmentChunk {
                    data: vec![1, 2],
                    mime_type: mime.to_string(),
                })
            }))
        };
        assert_eq!(
            read_data_url(chunks(""), 4).await.unwrap(),
            "data:image/png;base64,AQIBAg=="
        );
        assert!(read_data_url(chunks("image/png"), 3).await.is_err());
        assert!(read_data_url(chunks("image/jpeg"), 4).await.is_err());
        assert!(read_data_url(tokio_stream::empty(), 4).await.is_err());
    }
}
