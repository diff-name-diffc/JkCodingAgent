use super::*;
use crate::agent::db::KernelThreadBinding;
use crate::test_util::TempDirGuard;
use image::{DynamicImage, ImageFormat};
use std::io::Cursor;

fn fixture() -> (TempDirGuard, DispatcherDb) {
    let root = TempDirGuard::new("chat-images");
    let db = DispatcherDb::new(root.path().join("app.sqlite")).unwrap();
    db.upsert_kernel_thread_binding(&KernelThreadBinding {
        thread_id: "owner".into(),
        kind: "chat".into(),
        category_id: "tech".into(),
        project_id: String::new(),
        custom_title: None,
        cwd: root.path().to_string_lossy().into_owned(),
        created_at: "2026-01-01".into(),
        updated_at: "2026-01-01".into(),
    })
    .unwrap();
    (root, db)
}

fn encode(format: ImageFormat) -> Vec<u8> {
    let mut output = Cursor::new(Vec::new());
    DynamicImage::new_rgb8(6, 9)
        .write_to(&mut output, format)
        .unwrap();
    output.into_inner()
}

#[test]
fn accepts_four_formats_and_rejects_truncated_headers() {
    for (format, ext, mime) in [
        (ImageFormat::Png, "png", "image/png"),
        (ImageFormat::Jpeg, "jpg", "image/jpeg"),
        (ImageFormat::Gif, "gif", "image/gif"),
        (ImageFormat::WebP, "webp", "image/webp"),
    ] {
        let data = ImageData::prepare(encode(format)).unwrap();
        assert_eq!(
            (data.width, data.height, data.ext, data.mime),
            (6, 9, ext, mime)
        );
    }
    for malformed in [
        b"<html>not an image</html>".as_slice(),
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR",
        b"BM",
    ] {
        assert!(ImageData::prepare(malformed.to_vec()).is_err());
    }
}

#[test]
fn resized_bytes_and_reported_dimensions_match() {
    let mut encoded = Cursor::new(Vec::new());
    DynamicImage::new_rgb8(2400, 24)
        .write_to(&mut encoded, ImageFormat::Png)
        .unwrap();
    let mut raw = encoded.into_inner();
    raw.resize(1_500_001, 0);
    let data = ImageData::prepare(raw).unwrap();
    assert_eq!(data.mime, "image/jpeg");
    assert_eq!(data.width, 2048);
    let decoded = image::load_from_memory(&data.bytes).unwrap();
    assert_eq!(
        (decoded.width(), decoded.height()),
        (data.width, data.height)
    );
}

#[tokio::test]
async fn indexed_images_cannot_be_reused_by_another_session() {
    let (_root, db) = fixture();
    let saved = save_image(&db, "owner", encode(ImageFormat::Png), "user_paste", None)
        .await
        .unwrap();
    assert_eq!(
        resolve_image(&db, Some("owner"), &saved.id).unwrap(),
        saved.path
    );
    assert!(resolve_image(&db, Some("other"), &saved.id).is_err());
    assert!(resolve_image(&db, None, "../../image").is_err());
    let response = serve_image(&db, &saved.id).unwrap();
    assert_eq!(response.headers()["Content-Type"], "image/png");
    assert_eq!(response.body(), &saved.data.bytes);
    db.delete_kernel_thread_binding("owner").unwrap();
    assert!(serve_image(&db, &saved.id).is_err());
    assert!(
        save_image(&db, "owner", encode(ImageFormat::Png), "user_paste", None)
            .await
            .is_err()
    );
}

#[cfg(unix)]
#[tokio::test]
async fn refuses_redirected_image_directories_and_files() {
    use std::os::unix::fs::symlink;
    let (root, db) = fixture();
    let shared = root.path().join("shared");
    std::fs::create_dir(&shared).unwrap();
    let dir = db.data_root().unwrap().join("chat-images");
    symlink(&shared, &dir).unwrap();
    assert!(
        save_image(&db, "owner", encode(ImageFormat::Png), "user_paste", None)
            .await
            .is_err()
    );
    assert!(!shared.join("owner").exists());
    std::fs::remove_file(dir).unwrap();
    let saved = save_image(&db, "owner", encode(ImageFormat::Png), "user_paste", None)
        .await
        .unwrap();
    let moved = shared.join("moved.png");
    std::fs::rename(&saved.path, &moved).unwrap();
    symlink(&moved, &saved.path).unwrap();
    assert!(serve_image(&db, &saved.id).is_err());
    assert!(resolve_image(&db, Some("owner"), &saved.id).is_err());
}
