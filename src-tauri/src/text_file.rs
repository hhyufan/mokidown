//! 编辑器和本地历史共用的文本读取逻辑，统一限制文件大小并严格校验编码。
#[cfg(not(windows))]
use encoding_rs::{DecoderResult, Encoding, UTF_8};
use serde::Serialize;
use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

pub const MAX_TEXT_BYTES: u64 = 20 * 1024 * 1024;
const MAX_MARKDOWN_BYTES: u64 = 64 * 1024 * 1024;
const HEAD_BYTES: u64 = 8 * 1024;
pub const UTF8_BOM: &[u8] = b"\xef\xbb\xbf";

/// 按文件类型决定读取上限。
fn file_read_limit(path: &Path) -> u64 {
    if path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            ["md", "markdown", "mdx"]
                .iter()
                .any(|kind| ext.eq_ignore_ascii_case(kind))
        })
    {
        MAX_MARKDOWN_BYTES
    } else {
        MAX_TEXT_BYTES
    }
}

/// 使用指定系统代码页解码。
#[cfg(windows)]
fn decode_code_page(bytes: &[u8], code_page: u32) -> Option<String> {
    use windows_sys::Win32::Globalization::{MultiByteToWideChar, MB_ERR_INVALID_CHARS};
    let len = i32::try_from(bytes.len()).ok()?;
    let mut wide = vec![0; bytes.len()];
    // ANSI 代码页转换后的 UTF-16 码元数不会超过原字节数。
    let written = unsafe {
        MultiByteToWideChar(
            code_page,
            MB_ERR_INVALID_CHARS,
            bytes.as_ptr(),
            len,
            wide.as_mut_ptr(),
            len,
        )
    };
    (written > 0)
        .then(|| String::from_utf16(&wide[..written as usize]).ok())
        .flatten()
}

/// 尝试用系统默认编码解释文本。
#[cfg(windows)]
fn decode_system_text(bytes: &[u8], partial: bool) -> Option<(String, String)> {
    let code_page = unsafe { windows_sys::Win32::Globalization::GetACP() };
    if code_page == 65001 {
        return None;
    }
    let trailing = if partial {
        3.min(bytes.len().saturating_sub(1))
    } else {
        0
    };
    (0..=trailing)
        .find_map(|cut| decode_code_page(&bytes[..bytes.len() - cut], code_page))
        .map(|content| (content, format!("CP{code_page}")))
}

/// 处理平台不支持系统编码回退的情况。
#[cfg(not(windows))]
fn decode_system_text(bytes: &[u8], partial: bool) -> Option<(String, String)> {
    let locale = ["LC_ALL", "LC_CTYPE", "LANG"]
        .iter()
        .find_map(|name| std::env::var(name).ok().filter(|value| !value.is_empty()))?;
    let (_, label) = locale.split_once('.')?;
    let label = label.split('@').next()?;
    let encoding = Encoding::for_label(label.as_bytes())?;
    if encoding == UTF_8 {
        return None;
    }
    let mut decoder = encoding.new_decoder_without_bom_handling();
    let mut content =
        String::with_capacity(decoder.max_utf8_buffer_length_without_replacement(bytes.len())?);
    let (result, _) = decoder.decode_to_string_without_replacement(bytes, &mut content, !partial);
    (result == DecoderResult::InputEmpty).then(|| (content, encoding.name().to_owned()))
}

/// 按 Windows 代码页编码文本。禁用近似字符映射，转换失败或需用默认字符替代时返回错误。
#[cfg(windows)]
pub fn encode_code_page(content: &str, code_page: u32) -> Result<Vec<u8>, String> {
    use std::ptr::null;
    use windows_sys::Win32::Globalization::{WideCharToMultiByte, WC_NO_BEST_FIT_CHARS};
    if content.is_empty() {
        return Ok(Vec::new());
    }
    let wide: Vec<u16> = content.encode_utf16().collect();
    let len = i32::try_from(wide.len()).map_err(|error| error.to_string())?;
    let mut used_default = 0;
    let size = unsafe {
        WideCharToMultiByte(
            code_page,
            WC_NO_BEST_FIT_CHARS,
            wide.as_ptr(),
            len,
            std::ptr::null_mut(),
            0,
            null(),
            &mut used_default,
        )
    };
    if size <= 0 || used_default != 0 {
        return Err(format!("Text cannot be represented in CP{code_page}"));
    }
    let mut bytes = vec![0; size as usize];
    let written = unsafe {
        WideCharToMultiByte(
            code_page,
            WC_NO_BEST_FIT_CHARS,
            wide.as_ptr(),
            len,
            bytes.as_mut_ptr(),
            size,
            null(),
            &mut used_default,
        )
    };
    if written != size || used_default != 0 {
        return Err(format!("Text cannot be represented in CP{code_page}"));
    }
    Ok(bytes)
}

/// 文本文件操作的结构化错误。前端按类别处理失败，并可显示具体原因。
#[derive(Debug, Serialize)]
pub struct TextFileError {
    pub kind: &'static str,
    pub message: String,
}

impl TextFileError {
    /// 从稳定的错误类别生成可序列化的文本读取错误，供前端按类别处理。
    pub(super) fn new(kind: &'static str) -> Self {
        Self {
            kind,
            message: format!("Cannot read file as text: {kind}"),
        }
    }
}

/// 将文件读取失败转为调用方错误。
fn io_error(error: io::Error) -> TextFileError {
    TextFileError {
        kind: if error.kind() == io::ErrorKind::NotFound {
            "missing"
        } else {
            "unreadable"
        },
        message: error.to_string(),
    }
}

/// 成功解码的文档正文及对应编码，供编辑器在保存时保留原有编码。
#[derive(Debug)]
pub struct TextDocument {
    pub content: String,
    pub encoding: String,
}

/// 识别 UTF-8、带 BOM 的 UTF-16 和本机文本编码，返回正文及编码名。拒绝二进制内容和无效编码。
/// 仅在检查文件头时启用 partial，允许截断处留下未读完的字符。
pub(crate) fn decode(bytes: &[u8], partial: bool) -> Result<TextDocument, TextFileError> {
    if bytes.starts_with(&[0xff, 0xfe, 0, 0]) || bytes.starts_with(&[0, 0, 0xfe, 0xff]) {
        return Err(TextFileError::new("invalid-encoding"));
    }
    let (content, encoding) =
        if bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]) {
            let little = bytes[0] == 0xff;
            let body = &bytes[2..];
            if !partial && !body.len().is_multiple_of(2) {
                return Err(TextFileError::new("invalid-encoding"));
            }
            let mut units: Vec<u16> = body
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| {
                    if little {
                        u16::from_le_bytes(*pair)
                    } else {
                        u16::from_be_bytes(*pair)
                    }
                })
                .collect();
            if partial
                && units
                    .last()
                    .is_some_and(|unit| (0xd800..=0xdbff).contains(unit))
            {
                units.pop();
            }
            (
                String::from_utf16(&units).map_err(|_| TextFileError::new("invalid-encoding"))?,
                if little { "UTF-16LE" } else { "UTF-16BE" }.to_owned(),
            )
        } else {
            let has_bom = bytes.starts_with(UTF8_BOM);
            let body = bytes.strip_prefix(UTF8_BOM).unwrap_or(bytes);
            if body.contains(&0) {
                return Err(TextFileError::new("binary"));
            }
            let encoding = if has_bom { "UTF-8-BOM" } else { "UTF-8" };
            match std::str::from_utf8(body) {
                Ok(text) => (text.to_owned(), encoding.to_owned()),
                Err(error) if partial && error.error_len().is_none() => (
                    std::str::from_utf8(&body[..error.valid_up_to()])
                        .unwrap()
                        .to_owned(),
                    encoding.to_owned(),
                ),
                Err(_) if !has_bom => decode_system_text(body, partial)
                    .ok_or_else(|| TextFileError::new("invalid-encoding"))?,
                Err(_) => return Err(TextFileError::new("invalid-encoding")),
            }
        };
    validate_document(content, encoding)
}

/// 完整的 UTF-8 文件直接接管读取缓冲区。其他编码和无效字节仍按借用解码器的规则处理。
fn decode_owned(bytes: Vec<u8>) -> Result<TextDocument, TextFileError> {
    let mut content = match String::from_utf8(bytes) {
        Ok(content) => content,
        Err(error) => return decode(error.as_bytes(), false),
    };
    let encoding = if content.starts_with('\u{feff}') {
        content.remove(0);
        "UTF-8-BOM"
    } else {
        "UTF-8"
    };
    validate_document(content, encoding.to_owned())
}

/// 各种编码按解码后的 Unicode 码点统计控制字符，避免多字节字符稀释占比。
fn validate_document(content: String, encoding: String) -> Result<TextDocument, TextFileError> {
    let mut controls = 0;
    let mut length = 0;
    for character in content.chars() {
        if character == '\0' {
            return Err(TextFileError::new("binary"));
        }
        let code = character as u32;
        if code < 9 || (code > 13 && code < 32) || code == 127 {
            controls += 1;
        }
        length += 1;
    }
    if length > 0 && controls as f64 / length as f64 > 0.3 {
        return Err(TextFileError::new("binary"));
    }
    Ok(TextDocument { content, encoding })
}

/// 读取有限字节以防超大文件占用内存。
fn read_bounded(
    path: &Path,
    limit: u64,
    file_limit: u64,
) -> Result<(Vec<u8>, bool), TextFileError> {
    // 打开前排除目录和特殊文件，避免在命名管道等对象上阻塞。
    let metadata = std::fs::metadata(path).map_err(io_error)?;
    if !metadata.is_file() {
        return Err(TextFileError::new("not-file"));
    }
    let file = File::open(path).map_err(io_error)?;
    let metadata = file.metadata().map_err(io_error)?;
    if !metadata.is_file() {
        return Err(TextFileError::new("not-file"));
    }
    if metadata.len() > file_limit {
        return Err(TextFileError::new("too-large"));
    }
    // 只为本次读取的范围预留空间。多留一个字节探测文件末尾，避免缓冲区刚好写满时扩容。
    let mut bytes = Vec::new();
    bytes
        .try_reserve_exact(metadata.len().min(limit) as usize + 1)
        .map_err(|error| io_error(error.into()))?;
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    if bytes.len() as u64 > file_limit {
        return Err(TextFileError::new("too-large"));
    }
    let partial = bytes.len() as u64 > limit;
    bytes.truncate(limit as usize);
    Ok((bytes, partial))
}

/// 读取并严格解码整个普通文件。md、markdown 和 mdx 文件上限为 64 MiB，其余文件为 20 MiB。
/// 读取或解码失败时保留错误类别，便于区分文件缺失、超限和非文本内容。
pub fn read(path: &Path) -> Result<TextDocument, TextFileError> {
    let limit = file_read_limit(path);
    let (bytes, _) = read_bounded(path, limit, limit)?;
    decode_owned(bytes)
}

/// 按完整文件的大小上限检查文件，只解码前 8 KiB 做初筛。通过检查仍需在打开时校验全文。
pub fn check_head(path: &Path) -> Result<(), TextFileError> {
    let (bytes, partial) = read_bounded(path, HEAD_BYTES, file_read_limit(path))?;
    decode(&bytes, partial).map(|_| ())
}

/// 生成包含字节序标记的 UTF-16 数据。little 为真时使用小端序，否则使用大端序。
pub fn encode_utf16(content: &str, little: bool) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(2 + content.len() * 2);
    bytes.extend(if little { [0xff, 0xfe] } else { [0xfe, 0xff] });
    for unit in content.encode_utf16() {
        bytes.extend(if little {
            unit.to_le_bytes()
        } else {
            unit.to_be_bytes()
        });
    }
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 验证带或不带字节序标记都能复用缓冲。
    #[test]
    fn full_utf8_reads_reuse_the_bounded_buffer_with_or_without_bom() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("source.md");
        let content = "中文 😀\r\n".repeat(2049);
        for prefix in [&[][..], UTF8_BOM] {
            let input = [prefix, content.as_bytes()].concat();
            std::fs::write(&path, &input).unwrap();
            let limit = file_read_limit(&path);
            let (bytes, partial) = read_bounded(&path, limit, limit).unwrap();
            assert!(!partial);
            assert_eq!(bytes.capacity(), input.len() + 1);
            let allocation = bytes.as_ptr();
            let document = decode_owned(bytes).unwrap();
            assert_eq!(document.content.as_ptr(), allocation);
            assert_eq!(document.content, content);

            let (head, partial) = read_bounded(&path, HEAD_BYTES, limit).unwrap();
            assert!(partial);
            assert_eq!(head.capacity(), HEAD_BYTES as usize + 1);
            assert_eq!(head.as_slice(), &input[..HEAD_BYTES as usize]);
        }
    }

    /// 验证控制字符比例按 Unicode 字符计算。
    #[test]
    fn control_ratio_uses_unicode_scalars_across_encodings() {
        for (text, binary) in [
            ("\x01\x0e\x7f中文😀abcd", false), // 3/10 恰好达到允许上限。
            ("\x01\x0e\x7f中文😀abc", true),
            ("\t\n\x0b\x0c\r", false),
            ("正文\0结尾", true),
        ] {
            for (encoding, bytes) in [
                ("UTF-8", text.as_bytes().to_vec()),
                ("UTF-8-BOM", [UTF8_BOM, text.as_bytes()].concat()),
                ("UTF-16LE", encode_utf16(text, true)),
                ("UTF-16BE", encode_utf16(text, false)),
            ] {
                for result in [decode(&bytes, false), decode_owned(bytes)] {
                    if binary {
                        assert_eq!(result.unwrap_err().kind, "binary");
                    } else {
                        let document = result.unwrap();
                        assert_eq!(document.content, text);
                        assert_eq!(document.encoding, encoding);
                    }
                }
            }
        }
    }

    /// 验证两种解码路径的字节序与回退一致。
    #[test]
    fn full_and_borrowed_decoders_agree_on_boms_and_system_encoding_fallback() {
        let outcome = |result: Result<TextDocument, TextFileError>| {
            result
                .map(|doc| (doc.content, doc.encoding))
                .map_err(|error| error.kind)
        };
        for bytes in [
            &b"\xff\xfe\0\0"[..],
            b"\0\0\xfe\xff",
            b"\xef\xbb\xbf\xef\xbb\xbf",
            b"\xef\xbb\xbf\xf0\x9f",
            b"\xff\xfeA",
            b"caf\xe9",
            b"caf\xe9\0",
        ] {
            assert_eq!(
                outcome(decode_owned(bytes.to_vec())),
                outcome(decode(bytes, false)),
                "{bytes:?}"
            );
        }
    }

    /// 验证有字节序标记仍校验正文。
    #[test]
    fn bom_does_not_bypass_validation() {
        for bytes in [&b"\xef\xbb\xbfhello\0binary"[..], &b"\xff\xfe\0\0"[..]] {
            assert!(decode(bytes, false).is_err());
        }
        assert_eq!(
            decode(&[0xef, 0xbb, 0xbf, 0xff, 0xff], false)
                .unwrap_err()
                .kind,
            "invalid-encoding"
        );
    }

    /// 验证 UTF-16 往返无字符替换。
    #[test]
    fn utf16_round_trips_without_replacement_characters() {
        for little in [true, false] {
            let bytes = encode_utf16("中文 😀\r\nnext", little);
            let text = decode(&bytes, false).unwrap();
            assert_eq!(text.content, "中文 😀\r\nnext");
            assert_eq!(text.encoding, if little { "UTF-16LE" } else { "UTF-16BE" });
            assert_eq!(
                decode(&[&bytes[..], &[0]].concat(), false)
                    .unwrap_err()
                    .kind,
                "invalid-encoding"
            );
        }
    }

    /// 验证只有采样前缀允许尾部字符不完整。
    #[test]
    fn only_sampled_heads_allow_incomplete_trailing_characters() {
        let head = b"text \xf0\x9f";
        assert_eq!(decode(head, true).unwrap().content, "text ");
        assert!(decode(&[UTF8_BOM, head].concat(), false).is_err());
    }

    /// 验证旧代码页往返不发生近似替换。
    #[cfg(windows)]
    #[test]
    fn ansi_code_pages_round_trip_without_best_fit_substitution() {
        assert_eq!(decode_code_page(b"caf\xe9", 1252).as_deref(), Some("café"));
        assert_eq!(encode_code_page("café", 1252).unwrap(), b"caf\xe9");
        assert_eq!(decode_code_page(b"\x93\xfa", 932).as_deref(), Some("日"));
        assert_eq!(encode_code_page("日", 932).unwrap(), b"\x93\xfa");
        assert!(decode_code_page(b"\x93", 932).is_none());
        assert!(encode_code_page("日", 1252).is_err());
    }

    /// 验证所有入口拒绝二进制、超限和无效路径。
    #[test]
    fn all_text_readers_reject_binary_large_missing_and_directory_paths() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("renamed.md");
        std::fs::write(&path, b"hello\0binary").unwrap();
        assert_eq!(read(&path).unwrap_err().kind, "binary");
        assert!(check_head(&path).is_err());
        // 即使二进制数据出现在头部采样范围之外，也不能将文件载入编辑器或写入历史记录。
        let mut bytes = vec![b'a'; HEAD_BYTES as usize + 5];
        bytes.push(0);
        std::fs::write(&path, bytes).unwrap();
        assert_eq!(read(&path).unwrap_err().kind, "binary");
        File::create(&path)
            .unwrap()
            .set_len(MAX_MARKDOWN_BYTES + 1)
            .unwrap();
        assert_eq!(read(&path).unwrap_err().kind, "too-large");
        assert_eq!(read(root.path()).unwrap_err().kind, "not-file");
        assert_eq!(
            read(&root.path().join("missing")).unwrap_err().kind,
            "missing"
        );
        std::fs::write(&path, b"").unwrap();
        assert_eq!(read(&path).unwrap().content, "");
    }

    /// 验证嵌图文档适用独立上限。
    #[test]
    fn markdown_with_embedded_images_can_exceed_the_general_text_limit() {
        let root = tempfile::tempdir().unwrap();
        let markdown = root.path().join("images.MD");
        let plain = root.path().join("images.txt");
        let image = format!(
            "![image](data:image/png;base64,{})\n",
            "A".repeat(8 * 1024 * 1024)
        );
        let source = image.repeat(3);
        std::fs::write(&markdown, &source).unwrap();
        check_head(&markdown).unwrap();
        assert_eq!(read(&markdown).unwrap().content, source);
        std::fs::rename(markdown, &plain).unwrap();
        assert_eq!(read(&plain).unwrap_err().kind, "too-large");
    }
}
