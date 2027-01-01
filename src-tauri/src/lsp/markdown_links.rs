//! Marksman 可能漏掉被 .gitignore 先排除再放行的文档。只补充实际链接到的文件，不重扫整个工作区。
use super::file_uri;
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

const MAX_LINKS: usize = 128;

/// 匹配 Marksman 的 didCreate 文件过滤器，避免把图片、附件或其他文本格式当成 Markdown。
fn supported_document(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
}

/// 限定为无主机名的绝对文件 URI。在 URL 解析器折叠反斜杠、转义字符和路径前拒绝歧义输入。
fn local_document(uri: &str) -> Option<PathBuf> {
    let raw = uri.strip_prefix("file:///")?;
    if raw.len() > 32768
        || raw.starts_with('/')
        || raw.ends_with('/')
        || raw.contains(['\\', '#', '?', ' '])
        || raw.chars().any(char::is_control)
        || raw.split('%').skip(1).any(|part| {
            part.get(..2)
                .and_then(|hex| u8::from_str_radix(hex, 16).ok())
                .is_none_or(|byte| byte.is_ascii_control() || matches!(byte, b'/' | b'\\'))
        })
    {
        return None;
    }
    let url = tauri::Url::parse(uri).ok()?;
    if url.host().is_some() || !supported_document(Path::new(url.path())) {
        return None;
    }
    let path = url.to_file_path().ok()?;
    path.to_str()?;
    Some(path)
}

/// 使用会话启动时确定的根目录。先检查字面路径，再核验符号链接的真实去向和文件头。
/// 单项缺失或不可读时保留其原始诊断，批次中其他已确认存在的文件仍可被索引。
pub(super) fn notification(
    plugin_id: &str,
    root: &Path,
    uris: &[String],
) -> Result<Option<Value>, String> {
    if plugin_id != "mde.marksman" {
        return Err("Markdown link indexing requires a Marksman session".into());
    }
    if uris.len() > MAX_LINKS {
        return Err("Too many Markdown link targets".into());
    }
    let root_text = root.to_string_lossy();
    if uris.is_empty()
        || !root.is_absolute()
        || root_text.starts_with("//")
        || root_text.starts_with(r"\\")
    {
        return Ok(None);
    }
    let Ok(real_root) = root.canonicalize() else {
        return Ok(None);
    };
    let mut seen = HashSet::new();
    let mut files = Vec::new();
    for path in uris.iter().filter_map(|uri| local_document(uri)) {
        let Ok(relative) = path.strip_prefix(root) else {
            continue;
        };
        // 盘符只可能属于根路径，拒绝 Windows 的备用数据流。
        if (cfg!(windows) && relative.to_string_lossy().contains(':')) || !seen.insert(path.clone())
        {
            continue;
        }
        let Ok(real) = path.canonicalize() else {
            continue;
        };
        if real.starts_with(&real_root)
            && supported_document(&real)
            && crate::text_file::check_head(&real).is_ok()
        {
            files.push(json!({ "uri": file_uri(&path)? }));
        }
    }
    Ok((!files.is_empty()).then(|| {
        json!({
            "jsonrpc": "2.0", "method": "workspace/didCreateFiles", "params": { "files": files },
        })
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// 验证真实存在的 Markdown 文件合并为一批，并保留编码后的空格、中文和文件名中的井号。
    #[test]
    fn indexes_only_readable_markdown_in_this_workspace() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("项目");
        fs::create_dir_all(root.join("plugins/sdk")).unwrap();
        fs::create_dir_all(root.join("plugins/_template")).unwrap();
        let sdk = root.join("plugins/sdk/README.md");
        let template = root.join("plugins/_template/示例 #1.MARKDOWN");
        fs::write(&sdk, "# SDK").unwrap();
        fs::write(&template, "# 模板").unwrap();
        fs::write(root.join("image.png"), "text").unwrap();
        fs::write(root.join("binary.md"), [0u8; 1024]).unwrap();
        fs::create_dir(root.join("directory.md")).unwrap();
        let outside = directory.path().join("outside.md");
        fs::write(&outside, "# Outside").unwrap();

        let uris = [
            sdk.clone(),
            root.join("image.png"),
            root.join("binary.md"),
            root.join("directory.md"),
            root.join("missing.md"),
            outside,
            template.clone(),
            sdk.clone(),
        ]
        .map(|path| file_uri(&path).unwrap());
        let result = notification("mde.marksman", &root, &uris).unwrap();
        assert_eq!(
            result,
            Some(json!({
                "jsonrpc":"2.0",
                "method":"workspace/didCreateFiles",
                "params":{"files":[{"uri":file_uri(&sdk).unwrap()},{"uri":file_uri(&template).unwrap()}]}
            }))
        );
    }

    /// 空结果不发送通知，非 Marksman 会话和超量请求必须被拒绝。
    #[test]
    fn limits_requests_to_marksman_and_bounded_batches() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let missing = file_uri(&root.join("missing.md")).unwrap();
        assert!(notification("mde.html", root, &[]).is_err());
        assert!(notification("mde.marksman", root, &vec![missing.clone(); MAX_LINKS + 1]).is_err());
        assert_eq!(
            notification("mde.marksman", root, &[missing]).unwrap(),
            None
        );
    }

    /// Monaco 可把盘符冒号编码为 %3A，同一文件的两种 URI 只产生一项索引通知。
    #[cfg(windows)]
    #[test]
    fn accepts_encoded_drive_letters_without_duplicating_targets() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let path = root.join("note.md");
        fs::write(&path, "note").unwrap();
        let uri = file_uri(&path).unwrap();
        let (drive, tail) = uri.rsplit_once(":/").unwrap();
        let encoded = format!("{drive}%3A/{tail}");
        let message = notification("mde.marksman", root, &[encoded, uri.clone()])
            .unwrap()
            .unwrap();
        assert_eq!(message["params"]["files"], json!([{ "uri": uri }]));
    }

    /// 无需访问远程主机即可拒绝共享路径、异常转义、非文件链接和附加参数。
    #[test]
    fn rejects_remote_and_ambiguous_uris_before_file_access() {
        for uri in [
            "https://example.org/missing.md",
            "file://server/share/file.md",
            "file://localhost/share/file.md",
            "file:////server/share/file.md",
            "file:///%2Fserver/share/file.md",
            "file:///%5c%5cserver/share/file.md",
            r"file:///C:\notes\bad.md",
            "file:///C:/notes/%xy.md",
            "file:///C:/notes/%00.md",
            "file:///C:/notes/a.md?x=.md",
            "file:///C:/notes/a.md#b.md",
            "file:///C:",
        ] {
            assert!(local_document(uri).is_none(), "{uri}");
        }
    }

    /// 符号链接不能把读取范围扩大到工作区以外，也不能将非 Markdown 文件伪装为链接目标。
    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_escaping_the_workspace_or_changing_file_type() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("workspace");
        fs::create_dir(&root).unwrap();
        let external = directory.path().join("external.md");
        let other = root.join("other.txt");
        fs::write(&external, "external").unwrap();
        fs::write(&other, "other").unwrap();
        std::os::unix::fs::symlink(external, root.join("link.md")).unwrap();
        std::os::unix::fs::symlink(other, root.join("alias.md")).unwrap();
        let uris = ["link.md", "alias.md"].map(|name| file_uri(&root.join(name)).unwrap());
        assert_eq!(notification("mde.marksman", &root, &uris).unwrap(), None);
    }
}
