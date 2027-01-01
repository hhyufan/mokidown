//! 读取 Windows Shell 的本机缩略图，绝不向前端传输整张原图。
use super::picker_path;
use std::path::{Path, PathBuf};
use windows::{
    core::HSTRING,
    Win32::{
        Foundation::SIZE,
        Graphics::Gdi::{
            DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
            BITMAPINFOHEADER, DIB_RGB_COLORS, HBITMAP,
        },
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED},
        UI::Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_THUMBNAILONLY},
    },
};

struct Bitmap(HBITMAP);
impl Drop for Bitmap {
    /// 从 Shell 接管的位图即使解码失败也必须销毁。
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(self.0.into());
        }
    }
}

struct Com;
impl Drop for Com {
    /// 配对释放本工作线程的 COM 初始化。
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

/// 读取自上而下的 32 位像素，前八个字节为小端宽高，供画布直接使用。
fn thumbnail(path: &Path, edge: i32) -> Option<Vec<u8>> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        let _com = Com;
        let factory: IShellItemImageFactory =
            SHCreateItemFromParsingName(&HSTRING::from(path), None).ok()?;
        let bitmap = Bitmap(
            factory
                .GetImage(SIZE { cx: edge, cy: edge }, SIIGBF_THUMBNAILONLY)
                .ok()?,
        );
        let mut object = BITMAP::default();
        if GetObjectW(
            bitmap.0.into(),
            std::mem::size_of::<BITMAP>() as i32,
            Some((&mut object as *mut BITMAP).cast()),
        ) == 0
        {
            return None;
        }
        let (width, height) = (object.bmWidth, object.bmHeight);
        if !(1..=1024).contains(&width) || !(1..=1024).contains(&height) {
            return None;
        }
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bytes = vec![0u8; 8 + (width * height * 4) as usize];
        bytes[..4].copy_from_slice(&width.to_le_bytes());
        bytes[4..8].copy_from_slice(&height.to_le_bytes());
        let dc = GetDC(None);
        if dc.is_invalid() {
            return None;
        }
        let count = GetDIBits(
            dc,
            bitmap.0,
            0,
            height as u32,
            Some(bytes[8..].as_mut_ptr().cast()),
            &mut info,
            DIB_RGB_COLORS,
        );
        ReleaseDC(None, dc);
        if count != height {
            return None;
        }
        let opaque = bytes[8..]
            .as_chunks::<4>()
            .0
            .iter()
            .all(|pixel| pixel[3] == 0);
        for pixel in bytes[8..].as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
            let alpha = pixel[3];
            if opaque {
                pixel[3] = 255;
            } else if alpha != 0 && alpha != 255 {
                for value in &mut pixel[..3] {
                    *value = (u16::from(*value) * 255 / u16::from(alpha)).min(255) as u8;
                }
            }
        }
        Some(bytes)
    }
}

/// 限制预览尺寸和可请求的类型，后台交给系统缓存与本机编解码器，缺少缩略图时返回空数据。
#[tauri::command]
pub(crate) async fn picker_thumbnail(
    window: tauri::Window,
    path: PathBuf,
    edge: i32,
) -> Result<tauri::ipc::Response, String> {
    if !(window.label() == "main" || window.label().starts_with("reader-"))
        || !picker_path(&path)
        || !(32..=512).contains(&edge)
        || !path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| {
                matches!(
                    ext.to_ascii_lowercase().as_str(),
                    "jpg"
                        | "jpeg"
                        | "jfif"
                        | "png"
                        | "avif"
                        | "gif"
                        | "bmp"
                        | "webp"
                        | "tif"
                        | "tiff"
                        | "heic"
                        | "heif"
                        | "ico"
                        | "svg"
                        | "jxl"
                        | "dng"
                )
            })
    {
        return Err("invalid".into());
    }
    let pixels = tauri::async_runtime::spawn_blocking(move || thumbnail(&path, edge))
        .await
        .map_err(|err| err.to_string())?;
    Ok(tauri::ipc::Response::new(pixels.unwrap_or_default()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 用应用内置 PNG 验证 Shell 返回的宽高、像素长度和非透明内容，不读取用户的图库。
    #[test]
    fn app_icon_thumbnail() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("src")
            .join("assets")
            .join("app-icon.png");
        let bytes = thumbnail(&path, 128).unwrap();
        let w = u32::from_le_bytes(bytes[..4].try_into().unwrap());
        let h = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
        assert!(w <= 128 && h <= 128);
        assert_eq!(bytes.len(), (8 + w * h * 4) as usize);
        assert!(bytes[8..]
            .as_chunks::<4>()
            .0
            .iter()
            .any(|pixel| pixel[3] > 0));
    }
}
