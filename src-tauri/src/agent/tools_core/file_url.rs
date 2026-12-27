//! `file://` URL 解析与工作区拘禁校验。
//!
//! file: URL 可被用来读取任意本地文件，属于高危面：解析出本地路径后必须由调用方
//! 校验其位于当前工作区或授权目录内（fail-closed）。

/// 解析 `file:` URL 中的本地路径部分。同时覆盖 `file:///path`、`file://localhost/path`
/// 与单斜杠 `file:/path`（RFC 8089 合法形式，浏览器引擎会归一化为三斜杠）。
/// 仅接受空主机或 `localhost`；其他主机（`file://host/...`）无法在本地校验，直接拒绝。
pub(super) fn file_url_to_path(url: &str) -> Result<std::path::PathBuf, String> {
    // URL 解析器会为 file://host 补斜杠，先拒绝省略路径及相对路径的输入。
    let (scheme, rest) = url.split_once(':').ok_or("错误：无效的文件 URL")?;
    let raw = rest.split(['?', '#']).next().unwrap_or_default();
    if !scheme.eq_ignore_ascii_case("file")
        || !raw.starts_with('/')
        || raw
            .strip_prefix("//")
            .is_some_and(|authority| !authority.contains('/'))
    {
        return Err("错误：file:// URL 缺少本地绝对路径".into());
    }
    let parsed = reqwest::Url::parse(url).map_err(|e| format!("错误：无效的文件 URL：{e}"))?;
    if parsed.host_str().is_some() {
        return Err("错误：file:// URL 只支持本地主机".into());
    }
    parsed
        .to_file_path()
        .map_err(|_| "错误：无法解析文件 URL 为本地路径".into())
}

#[cfg(test)]
mod tests {
    use super::file_url_to_path;

    #[test]
    fn file_url_to_path_parses_local_paths() {
        assert_eq!(
            file_url_to_path("file:///etc/passwd").unwrap(),
            std::path::PathBuf::from("/etc/passwd")
        );
        assert_eq!(
            file_url_to_path("file:///Users/jk/a.png").unwrap(),
            std::path::PathBuf::from("/Users/jk/a.png")
        );
        assert_eq!(
            file_url_to_path("file://localhost/tmp/x.html").unwrap(),
            std::path::PathBuf::from("/tmp/x.html")
        );
        // 单斜杠形式（RFC 8089）同样必须被解析并纳入校验
        assert_eq!(
            file_url_to_path("file:/etc/passwd").unwrap(),
            std::path::PathBuf::from("/etc/passwd")
        );
    }

    #[test]
    fn file_url_to_path_decodes_percent_escapes() {
        assert_eq!(
            file_url_to_path("file:///dir/file%20name.png").unwrap(),
            std::path::PathBuf::from("/dir/file name.png")
        );
    }

    #[test]
    fn file_url_to_path_rejects_remote_hosts_and_missing_path() {
        assert!(file_url_to_path("file://remote/share/x").is_err());
        assert!(file_url_to_path("file://localhost").is_err());
        assert!(file_url_to_path("file://").is_err());
        assert!(file_url_to_path("https://example.com").is_err());
    }

    #[test]
    fn file_url_keeps_path_characters_but_excludes_query_and_fragment() {
        assert_eq!(
            file_url_to_path("file:///a+b%20%E4%B8%AD%ZZ?x#z").unwrap(),
            std::path::PathBuf::from("/a+b 中%ZZ")
        );
        assert!(file_url_to_path("file:relative").is_err());
        assert!(file_url_to_path("file://localhost?x=/").is_err());
    }
}
