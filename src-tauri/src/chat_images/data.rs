//! 粘贴、网络下载与图片编辑都以实际文件头识别格式，尺寸和 MIME 与最终字节保持一致。
use anyhow::{Context, Result};
use image::{imageops::FilterType, ImageFormat, ImageReader};
use std::io::Cursor;

const COMPRESS_THRESHOLD: usize = 1_500_000;
const MAX_DIM: u32 = 2048;

pub(crate) struct ImageData {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
    pub ext: &'static str,
    pub width: u32,
    pub height: u32,
}

impl ImageData {
    pub(crate) fn prepare(bytes: Vec<u8>) -> Result<Self> {
        let format = image::guess_format(&bytes).context("无法识别图片内容")?;
        let ext = match format {
            ImageFormat::Png => "png",
            ImageFormat::Jpeg => "jpg",
            ImageFormat::WebP => "webp",
            ImageFormat::Gif => "gif",
            _ => anyhow::bail!("仅支持 PNG、JPEG、WebP 或 GIF"),
        };
        let reader = ImageReader::with_format(Cursor::new(&bytes), format);
        if bytes.len() < COMPRESS_THRESHOLD || format == ImageFormat::Gif {
            let (width, height) = reader.into_dimensions().context("无效的图片头")?;
            return Ok(Self {
                bytes,
                mime: format.to_mime_type(),
                ext,
                width,
                height,
            });
        }
        let img = reader.decode().context("解码图片失败")?;
        let (width, height) = (img.width(), img.height());
        let resized = if width.max(height) > MAX_DIM {
            img.resize(MAX_DIM, MAX_DIM, FilterType::Lanczos3)
        } else {
            img
        };
        let (new_width, new_height) = (resized.width(), resized.height());
        let mut compressed = Vec::with_capacity(bytes.len() / 2);
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut compressed, 92)
            .encode_image(&resized.into_rgb8())
            .context("压缩图片失败")?;
        if compressed.len() < bytes.len() {
            return Ok(Self {
                bytes: compressed,
                mime: "image/jpeg",
                ext: "jpg",
                width: new_width,
                height: new_height,
            });
        }
        Ok(Self {
            bytes,
            mime: format.to_mime_type(),
            ext,
            width,
            height,
        })
    }
}
