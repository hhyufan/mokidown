use serde::Serialize;

/// 菜单粘贴使用的剪贴板快照，分别返回文本、文件路径、HTML 和可选图像。
#[derive(Serialize)]
pub(crate) struct ClipboardContents {
    text: String,
    paths: Vec<String>,
    cut: bool,
    html: String,
    image: Option<ClipboardImage>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClipboardImage {
    mime: &'static str,
    content_base64: String,
}

/// 在后台读取 Windows 剪贴板中的文本和文件路径。启用图片粘贴时还会尝试读取 HTML 和图像。
/// 平台不支持或无法打开剪贴板时返回错误。
#[tauri::command]
pub(crate) async fn read_clipboard_for_paste(
    include_image: bool,
) -> Result<ClipboardContents, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || windows_clipboard::read(include_image))
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = include_image;
        Err("System clipboard paste is unavailable on this platform".into())
    }
}

/// 仅允许主编辑器将 Base64 编码的 PNG 和可选的 DIB 位图写入系统剪贴板，替换原有内容。
#[cfg(windows)]
#[tauri::command]
pub(crate) async fn write_clipboard_image(
    window: tauri::WebviewWindow,
    content_base64: String,
    dib_base64: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the editor can copy images".into());
    }
    let owner = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
    tauri::async_runtime::spawn_blocking(move || {
        windows_clipboard::write(owner, &content_base64, dib_base64.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 写入资源管理器识别的文件列表和粘贴意图。剪切只登记意图，不提前移动文件。
#[cfg(windows)]
#[tauri::command]
pub(crate) async fn write_clipboard_paths(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
    cut: bool,
) -> Result<(), String> {
    if window.label() != "main" && !window.label().starts_with("reader-") {
        return Err("Invalid window".into());
    }
    let owner = window.hwnd().map_err(|err| err.to_string())?.0 as isize;
    tauri::async_runtime::spawn_blocking(move || windows_clipboard::write_paths(owner, &paths, cut))
        .await
        .map_err(|err| err.to_string())?
}

#[cfg(windows)]
mod windows_clipboard {
    use super::{ClipboardContents, ClipboardImage};
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::io;
    use windows_sys::Win32::Foundation::{GlobalFree, HGLOBAL, HWND};
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardData, OpenClipboard, RegisterClipboardFormatW,
        SetClipboardData,
    };
    use windows_sys::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
    };
    use windows_sys::Win32::UI::Shell::DragQueryFileW;

    const CF_DIB: u32 = 8;
    const CF_UNICODETEXT: u32 = 13;
    const CF_DIBV5: u32 = 17;
    const CF_HDROP: u32 = 15;
    /// 与资源管理器协商复制或移动，缺少此格式时只复制。
    fn drop_effect_format() -> u32 {
        let format = windows_sys::w!("Preferred DropEffect");
        unsafe { RegisterClipboardFormatW(format) }
    }

    /// 序列化 DROPFILES 头和双零结尾的 UTF-16 绝对路径列表。
    fn drop_files(paths: &[String]) -> Result<Vec<u8>, String> {
        if paths.is_empty() {
            return Err("Empty file list".into());
        }
        let mut bytes = vec![0; 20];
        bytes[0] = 20;
        bytes[16] = 1;
        for path in paths {
            if path.contains('\0') || !std::path::Path::new(path).is_absolute() {
                return Err("Invalid file path".into());
            }
            bytes.extend(path.encode_utf16().chain([0]).flat_map(u16::to_le_bytes));
        }
        bytes.extend([0, 0]);
        Ok(bytes)
    }

    /// 提前分配两个缓冲区，写入成功后由系统持有内存。
    pub(super) fn write_paths(owner: HWND, paths: &[String], cut: bool) -> Result<(), String> {
        let data = drop_files(paths)?;
        let format = drop_effect_format();
        if format == 0 {
            return Err(io::Error::last_os_error().to_string());
        }
        let files = ClipboardBuffer::new(&data).map_err(|err| err.to_string())?;
        let effect = ClipboardBuffer::new(&if cut { 2u32 } else { 1u32 }.to_le_bytes())
            .map_err(|err| err.to_string())?;
        let _clipboard = open(owner).map_err(|err| err.to_string())?;
        if unsafe { EmptyClipboard() } == 0 {
            return Err(io::Error::last_os_error().to_string());
        }
        files.publish(CF_HDROP).map_err(|err| err.to_string())?;
        effect.publish(format).map_err(|err| err.to_string())
    }

    /// 只验证编码，不触碰用户当前的剪贴板。
    #[test]
    fn encodes_file_list_for_explorer() {
        let data = drop_files(&[r"C:\目录\a".into(), r"D:\b.md".into()]).unwrap();
        assert_eq!(data[0], 20);
        assert_eq!(data[16], 1);
        let names = data[20..]
            .as_chunks::<2>()
            .0
            .iter()
            .copied()
            .map(u16::from_le_bytes)
            .collect::<Vec<_>>();
        assert_eq!(
            String::from_utf16(&names).unwrap(),
            "C:\\目录\\a\0D:\\b.md\0\0"
        );
        assert!(drop_files(&["relative".into()]).is_err());
    }
    const BMP_HEADER_SIZE: u32 = 14;
    const PNG_NAME: [u16; 4] = [b'P' as u16, b'N' as u16, b'G' as u16, 0];

    struct OpenClipboardGuard;

    impl Drop for OpenClipboardGuard {
        /// 释放系统剪贴板的占用。
        fn drop(&mut self) {
            unsafe { CloseClipboard() };
        }
    }

    /// 申请打开系统剪贴板。
    fn open(owner: HWND) -> io::Result<OpenClipboardGuard> {
        for attempt in 0..3 {
            if attempt > 0 {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            if unsafe { OpenClipboard(owner) } != 0 {
                return Ok(OpenClipboardGuard);
            }
        }
        Err(io::Error::last_os_error())
    }

    struct ClipboardBuffer(HGLOBAL);

    impl ClipboardBuffer {
        /// 为待写入内容分配系统内存。
        fn new(bytes: &[u8]) -> io::Result<Self> {
            unsafe {
                let handle = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
                if handle.is_null() {
                    return Err(io::Error::last_os_error());
                }
                let buffer = Self(handle);
                let memory = GlobalLock(handle).cast::<u8>();
                if memory.is_null() {
                    return Err(io::Error::last_os_error());
                }
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), memory, bytes.len());
                GlobalUnlock(handle);
                Ok(buffer)
            }
        }

        /// 将数据所有权交给剪贴板。
        fn publish(mut self, format: u32) -> io::Result<()> {
            if unsafe { SetClipboardData(format, self.0 as _) } == 0 {
                return Err(io::Error::last_os_error());
            }
            // SetClipboardData 成功后，句柄交由 Windows 管理。
            self.0 = std::ptr::null_mut();
            Ok(())
        }
    }

    impl Drop for ClipboardBuffer {
        /// 释放尚未移交的本地内存。
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { GlobalFree(self.0) };
            }
        }
    }

    /// 校验编码长度和 PNG 签名后清空剪贴板，再发布可用格式。结构不符的 DIB 会被忽略。
    /// 任一格式发布成功即返回成功，全部失败时无法恢复原内容。
    pub(super) fn write(owner: HWND, png: &str, bitmap: Option<&str>) -> Result<(), String> {
        let decode = |data: &str, max: usize| {
            if data.len() > max.div_ceil(3) * 4 {
                return Err("Clipboard image is too large".to_owned());
            }
            STANDARD.decode(data).map_err(|error| error.to_string())
        };
        let png = decode(png, 32 * 1024 * 1024)?;
        if !png.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("Invalid PNG clipboard image".into());
        }
        let format = unsafe { RegisterClipboardFormatW(PNG_NAME.as_ptr()) };
        if format == 0 {
            return Err(io::Error::last_os_error().to_string());
        }
        let png = ClipboardBuffer::new(&png).map_err(|error| error.to_string())?;
        let bitmap = bitmap
            .map(|data| decode(data, 16 * 1024 * 1024 + 124))
            .transpose()?
            .filter(|data| {
                let word =
                    |offset| u32::from_le_bytes(data[offset..offset + 4].try_into().unwrap());
                data.len() >= 124
                    && word(0) == 124
                    && (word(4) as i32) > 0
                    && (word(8) as i32) < 0
                    && (word(4) as usize)
                        .checked_mul((word(8) as i32).unsigned_abs() as usize)
                        .and_then(|pixels| pixels.checked_mul(4))
                        .is_some_and(|size| size == data.len() - 124)
            })
            .and_then(|bytes| ClipboardBuffer::new(&bytes).ok());
        let _clipboard = open(owner).map_err(|error| error.to_string())?;
        if unsafe { EmptyClipboard() } == 0 {
            return Err(io::Error::last_os_error().to_string());
        }
        let png = png.publish(format);
        if bitmap.is_some_and(|buffer| buffer.publish(CF_DIBV5).is_ok()) {
            return Ok(());
        }
        png.map_err(|error| error.to_string())
    }

    /// 在同一次剪贴板会话中读取各格式。启用图片粘贴时，文件路径和纯文本优先于图像。
    /// 若没有文件路径，且文本为空或同时含有 HTML，则取出图像并在释放剪贴板后编码为 Base64。
    pub(super) fn read(include_image: bool) -> Result<ClipboardContents, String> {
        let (text, paths, cut, html, image) = {
            let _clipboard = open(0).map_err(|error| error.to_string())?;
            let text = with_format(CF_UNICODETEXT, |bytes| {
                let units: Vec<_> = bytes
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|pair| u16::from_le_bytes(*pair))
                    .take_while(|unit| *unit != 0)
                    .collect();
                Some(String::from_utf16_lossy(&units))
            })
            .unwrap_or_default();
            let paths = read_paths();
            let cut = !paths.is_empty()
                && with_format(drop_effect_format(), |bytes| {
                    Some(bytes.get(..4)? == 2u32.to_le_bytes())
                })
                .unwrap_or(false);
            let html = if include_image {
                read_html()
            } else {
                String::new()
            };
            let image =
                if include_image && paths.is_empty() && (text.is_empty() || !html.is_empty()) {
                    read_image()
                } else {
                    None
                };
            (text, paths, cut, html, image)
        };
        Ok(ClipboardContents {
            text,
            paths,
            cut,
            html,
            image: image.map(|(mime, bytes)| ClipboardImage {
                mime,
                content_base64: STANDARD.encode(bytes),
            }),
        })
    }

    /// 提取已复制文件的路径列表。
    fn read_paths() -> Vec<String> {
        // CF_HDROP 由剪贴板持有，此处不能释放。
        let drop = unsafe { GetClipboardData(CF_HDROP) };
        if drop == 0 {
            return Vec::new();
        }
        let count = unsafe { DragQueryFileW(drop, u32::MAX, std::ptr::null_mut(), 0) };
        (0..count)
            .filter_map(|index| {
                let size = unsafe { DragQueryFileW(drop, index, std::ptr::null_mut(), 0) };
                if size == 0 {
                    return None;
                }
                let mut path = vec![0; size as usize + 1];
                let copied = unsafe { DragQueryFileW(drop, index, path.as_mut_ptr(), size + 1) };
                (copied != 0).then(|| String::from_utf16_lossy(&path[..copied as usize]))
            })
            .collect()
    }

    /// 提取剪贴板中的网页片段。
    fn read_html() -> String {
        let name: Vec<u16> = "HTML Format\0".encode_utf16().collect();
        let format = unsafe { RegisterClipboardFormatW(name.as_ptr()) };
        with_format(format, |bytes| {
            let header = String::from_utf8_lossy(bytes.get(..bytes.len().min(1024))?);
            let offset = |key| -> Option<usize> {
                header
                    .split_once(key)?
                    .1
                    .lines()
                    .next()?
                    .trim()
                    .parse()
                    .ok()
            };
            let start = offset("StartFragment:")?;
            let end = offset("EndFragment:")?;
            Some(String::from_utf8_lossy(bytes.get(start..end)?).into_owned())
        })
        .unwrap_or_default()
    }

    /// 按指定格式访问剪贴板数据。
    fn with_format<T>(format: u32, read: impl FnOnce(&[u8]) -> Option<T>) -> Option<T> {
        if format == 0 {
            return None;
        }
        // 读取期间保持剪贴板打开，在解锁缓冲区前复制结果。
        unsafe {
            let handle = GetClipboardData(format);
            if handle == 0 {
                return None;
            }
            let handle = handle as windows_sys::Win32::Foundation::HGLOBAL;
            let size = GlobalSize(handle);
            if size == 0 || size > isize::MAX as usize {
                return None;
            }
            let data = GlobalLock(handle).cast::<u8>();
            if data.is_null() {
                return None;
            }
            let result = read(std::slice::from_raw_parts(data, size));
            GlobalUnlock(handle);
            result
        }
    }

    /// 读取图片格式的剪贴板内容。
    fn read_image() -> Option<(&'static str, Vec<u8>)> {
        let png = unsafe { RegisterClipboardFormatW(PNG_NAME.as_ptr()) };
        with_format(png, |bytes| {
            bytes
                .starts_with(b"\x89PNG\r\n\x1a\n")
                .then(|| ("image/png", bytes.to_vec()))
        })
        .or_else(|| {
            [CF_DIBV5, CF_DIB]
                .into_iter()
                .find_map(|format| with_format(format, dib_as_bmp))
                .map(|bytes| ("image/bmp", bytes))
        })
    }

    /// 为设备无关位图补齐 BMP 文件头。
    fn dib_as_bmp(dib: &[u8]) -> Option<Vec<u8>> {
        let word = |start| {
            Some(u16::from_le_bytes(
                dib.get(start..start + 2)?.try_into().ok()?,
            ))
        };
        let dword = |start| {
            Some(u32::from_le_bytes(
                dib.get(start..start + 4)?.try_into().ok()?,
            ))
        };
        let header = dword(0)?;
        let palette_entries = |bits| match bits {
            1 | 4 | 8 => 1u32 << bits,
            _ => 0,
        };
        let pixel_offset = match header {
            12 => header + palette_entries(word(10)?) * 3,
            40.. => {
                let colors = match dword(32)? {
                    0 => palette_entries(word(14)?),
                    colors => colors,
                };
                let masks = match (header, dword(16)?) {
                    (40, 3) => 12, // BI_BITFIELDS 在位图头后存放三个 DWORD 掩码。
                    (40, 6) => 16, // BI_ALPHABITFIELDS 多一个透明度通道掩码。
                    _ => 0,
                };
                header
                    .checked_add(masks)?
                    .checked_add(colors.checked_mul(4)?)?
            }
            _ => return None,
        };
        let dib_size = u32::try_from(dib.len()).ok()?;
        if pixel_offset >= dib_size {
            return None;
        }
        let size = dib_size.checked_add(BMP_HEADER_SIZE)?;
        let mut bmp = Vec::with_capacity(size as usize);
        bmp.extend_from_slice(b"BM");
        bmp.extend_from_slice(&size.to_le_bytes());
        bmp.extend_from_slice(&[0; 4]);
        bmp.extend_from_slice(&(pixel_offset + BMP_HEADER_SIZE).to_le_bytes());
        bmp.extend_from_slice(dib);
        Some(bmp)
    }
}
