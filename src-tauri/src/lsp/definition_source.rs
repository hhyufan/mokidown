//! 当语言服务只给出定义坐标时，按需读取声明和相邻注释，不创建编辑器模型。
use std::{fs, io::Read, path::Path};

const MAX_BYTES: u64 = 2 * 1024 * 1024;

/// 只接受当前插件声明的源码后缀。扩展名配置可带前导点。
fn supported(path: &Path, extensions: &[String]) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            extensions
                .iter()
                .any(|value| ext.eq_ignore_ascii_case(value.trim_start_matches('.')))
        })
}

/// 按 LSP 的零基行号提取前后各 16 行。检查实际文件路径，拒绝共享路径、越界链接和二进制文件。
pub(super) fn excerpt(
    root: &Path,
    extensions: &[String],
    uri: &str,
    line: u32,
) -> Option<Vec<String>> {
    let path = super::local_file(uri)?;
    let relative = path.strip_prefix(root).ok()?;
    if !root.is_absolute()
        || root.to_string_lossy().starts_with("//")
        || root.to_string_lossy().starts_with(r"\\")
        || (cfg!(windows) && relative.to_string_lossy().contains(':'))
        || !supported(&path, extensions)
    {
        return None;
    }
    let real = path.canonicalize().ok()?;
    if !real.starts_with(root.canonicalize().ok()?) || !supported(&real, extensions) {
        return None;
    }
    let info = fs::metadata(&real).ok()?;
    if !info.is_file() || info.len() > MAX_BYTES {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(real)
        .ok()?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > MAX_BYTES {
        return None;
    }
    let text = crate::text_file::decode(&bytes, false).ok()?.content;
    let line = line as usize;
    let start = line.saturating_sub(16);
    let lines: Vec<_> = text.lines().skip(start).take(line - start + 17).collect();
    if lines.len() <= line - start || lines.iter().map(|s| s.len()).sum::<usize>() > 32 * 1024 {
        return None;
    }
    Some(lines.into_iter().map(String::from).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lsp::file_uri;

    /// 只返回定义附近的文本，不退回到文件头或跨越会话目录。
    #[test]
    fn reads_only_source_near_the_definition() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("workspace");
        fs::create_dir(&root).unwrap();
        let file = root.join("函数 #1.ts");
        let uri = file_uri(&file).unwrap();
        let exts = vec!["ts".into()];
        fs::write(
            &file,
            format!(
                "{}/// 测试\r\nfunction test() {{}}\r\n{}",
                "\r\n".repeat(30),
                "\n".repeat(30)
            ),
        )
        .unwrap();
        let lines = excerpt(&root, &exts, &uri, 31).unwrap();
        assert_eq!(lines.len(), 33);
        assert_eq!(lines[15], "/// 测试");
        assert_eq!(lines[16], "function test() {}");
        assert!(excerpt(&root, &exts, &uri, u32::MAX).is_none());
        assert!(excerpt(&root, &["py".into()], &uri, 31).is_none());
        assert!(excerpt(&root, &exts, "file://server/share/file.ts", 0).is_none());
        let other = dir.path().join("other.ts");
        fs::write(&other, "outside").unwrap();
        assert!(excerpt(&root, &exts, &file_uri(&other).unwrap(), 0).is_none());
        fs::write(&file, [0; 1024]).unwrap();
        assert!(excerpt(&root, &exts, &uri, 0).is_none());
        fs::write(&file, vec![b'a'; MAX_BYTES as usize + 1]).unwrap();
        assert!(excerpt(&root, &exts, &uri, 0).is_none());
    }
}
