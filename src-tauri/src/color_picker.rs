//! 实时屏幕取色和原生悬浮放大镜，按请求窗口和会话标识回传取色结果。

use std::sync::Mutex;

use serde::Deserialize;
use tauri::{AppHandle, Manager, WebviewWindow};

/// 以 RGB 三元组传给原生放大镜的底色和边框色。
#[derive(Clone, Copy, Deserialize)]
pub struct LoupePalette {
    #[cfg_attr(not(windows), allow(dead_code))]
    surface: [u8; 3],
    #[cfg_attr(not(windows), allow(dead_code))]
    border: [u8; 3],
}

impl Default for LoupePalette {
    /// 返回取色浮窗的浅色默认值。
    fn default() -> Self {
        Self {
            surface: [255, 255, 255],
            border: [209, 229, 255],
        }
    }
}

/// 放大镜合成背景所用的壁纸像素及其宽高，尺寸描述图像本身。
#[derive(Deserialize)]
pub struct LoupeWallpaper {
    #[cfg_attr(not(windows), allow(dead_code))]
    width: i32,
    #[cfg_attr(not(windows), allow(dead_code))]
    height: i32,
    #[cfg_attr(not(windows), allow(dead_code))]
    pixels: String,
}

/// 多个窗口共享的取色会话。保存请求窗口及标识，应用释放状态时停止尚在运行的取色器。
#[derive(Default)]
pub struct ColorPickerState {
    session: Mutex<Option<ActiveSession>>,
}

struct ActiveSession {
    id: String,
    owner: String,
    native: platform::Session,
}

impl Drop for ColorPickerState {
    /// 释放残留的取色会话。
    fn drop(&mut self) {
        if let Ok(mut slot) = self.session.lock() {
            if let Some(session) = slot.take() {
                session.native.stop();
            }
        }
    }
}

/// 为调用窗口启动屏幕取色，放大镜可沿用默认配色或使用传入的主题和壁纸。
/// 应用同时只允许一个会话。成功仅表示取色器已就绪，预览、选中和取消事件携带会话标识发回原窗口。
/// 已有活动会话、平台不支持或原生钩子初始化失败时返回错误。
#[tauri::command]
pub async fn start_color_pick(
    app: AppHandle,
    window: WebviewWindow,
    session_id: String,
    palette: Option<LoupePalette>,
    wallpaper: Option<LoupeWallpaper>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        open_session(
            &app,
            &window,
            session_id,
            palette.unwrap_or_default(),
            wallpaper,
        )
    })
    .await
    .map_err(|error| format!("colour picker task failed: {error}"))?
}

/// 停止调用窗口持有的指定取色会话并等待原生线程退出。
/// 窗口或会话标识不匹配时直接成功，避免旧窗口的清理请求关闭后续会话。
#[tauri::command]
pub async fn stop_color_pick(
    app: AppHandle,
    window: WebviewWindow,
    session_id: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || close_session(&app, window.label(), &session_id))
        .await
        .map_err(|error| format!("colour picker task failed: {error}"))?
}

/// 登记新的取色会话。
fn open_session(
    app: &AppHandle,
    window: &WebviewWindow,
    session_id: String,
    palette: LoupePalette,
    wallpaper: Option<LoupeWallpaper>,
) -> Result<(), String> {
    let state = app.state::<ColorPickerState>();
    let mut slot = state
        .session
        .lock()
        .map_err(|_| "the colour picker state is poisoned".to_string())?;

    if slot
        .as_ref()
        .is_some_and(|session| !session.native.is_finished())
    {
        return Err("another colour picker is already open".into());
    }

    let native = platform::start(app, window, &session_id, palette, wallpaper)?;
    *slot = Some(ActiveSession {
        id: session_id,
        owner: window.label().into(),
        native,
    });
    Ok(())
}

/// 结束当前取色并清理会话。
fn close_session(app: &AppHandle, owner: &str, session_id: &str) -> Result<(), String> {
    let state = app.state::<ColorPickerState>();
    let mut slot = state
        .session
        .lock()
        .map_err(|_| "the colour picker state is poisoned".to_string())?;

    if slot
        .as_ref()
        .is_some_and(|session| session.owner == owner && session.id == session_id)
    {
        if let Some(session) = slot.take() {
            session.native.stop();
        }
    }

    Ok(())
}

#[cfg(windows)]
mod platform {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr::null_mut;
    use std::sync::mpsc::{self, Receiver, Sender};
    use std::sync::{Arc, Mutex};
    use std::thread::{self, JoinHandle};
    use std::time::{Duration, Instant};

    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use tauri::{AppHandle, Emitter, WebviewWindow};
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, ClientToScreen, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject,
        GetDC, GetDeviceCaps, GetMonitorInfoW, GetPixel, MonitorFromPoint, ReleaseDC, SelectObject,
        AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION,
        CLR_INVALID, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, LOGPIXELSX, MONITORINFO,
        MONITOR_DEFAULTTONEAREST, SRCCOPY,
    };
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE};
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, CreateWindowExW, DefWindowProcW, DestroyWindow, GetClientRect,
        GetCursorPos, GetForegroundWindow, GetMessageW, IsIconic, IsWindowVisible, KillTimer,
        PostThreadMessageW, RegisterClassW, SetTimer, SetWindowDisplayAffinity, SetWindowsHookExW,
        ShowWindow, UnhookWindowsHookEx, UnregisterClassW, UpdateLayeredWindow, CS_HREDRAW,
        CS_VREDRAW, HTTRANSPARENT, MSG, MSLLHOOKSTRUCT, SW_SHOWNOACTIVATE, ULW_ALPHA,
        WDA_EXCLUDEFROMCAPTURE, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_MOUSEMOVE, WM_NCHITTEST, WM_QUIT,
        WM_RBUTTONDOWN, WM_TIMER, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
    };

    use super::{LoupePalette, LoupeWallpaper};

    const PREVIEW_INTERVAL: Duration = Duration::from_millis(16);
    const MAGNIFIER_INTERVAL: Duration = Duration::from_millis(12);
    const CANCEL_TICK_MS: u32 = 33;

    const GRID_CELLS: i32 = 13;
    const GRID_HALF: i32 = GRID_CELLS / 2;

    struct Wallpaper {
        owner: isize,
        width: i32,
        height: i32,
        pixels: Vec<u8>,
    }

    impl Wallpaper {
        /// 解码用于浮窗合成的壁纸。
        fn decode(owner: isize, payload: LoupeWallpaper) -> Option<Self> {
            let LoupeWallpaper {
                width,
                height,
                pixels,
            } = payload;
            if !(1..=1024).contains(&width) || !(1..=1024).contains(&height) {
                return None;
            }
            let len = width as usize * height as usize * 3;
            if pixels.len() != len.div_ceil(3) * 4 {
                return None;
            }
            let pixels = STANDARD.decode(pixels).ok()?;
            (pixels.len() == len).then_some(Self {
                owner,
                width,
                height,
                pixels,
            })
        }

        /// 计算取样区域覆盖的视口。
        fn viewport(&self) -> Option<WallpaperViewport<'_>> {
            let owner = HWND(self.owner as *mut c_void);
            let mut rect = RECT::default();
            let mut origin = POINT::default();
            unsafe {
                if IsIconic(owner).as_bool() || !IsWindowVisible(owner).as_bool() {
                    return None;
                }
                GetClientRect(owner, &mut rect).ok()?;
                if !ClientToScreen(owner, &mut origin).as_bool() {
                    return None;
                }
            }
            if rect.right <= 0 || rect.bottom <= 0 {
                return None;
            }
            Some(WallpaperViewport::new(
                self,
                RECT {
                    left: origin.x,
                    top: origin.y,
                    right: origin.x + rect.right,
                    bottom: origin.y + rect.bottom,
                },
            ))
        }
    }

    struct WallpaperViewport<'a> {
        wallpaper: &'a Wallpaper,
        rect: RECT,
        image_left: f64,
        image_top: f64,
        scale: f64,
    }

    impl<'a> WallpaperViewport<'a> {
        /// 按窗口大小居中裁切壁纸。
        fn new(wallpaper: &'a Wallpaper, rect: RECT) -> Self {
            // 与界面壁纸保持一致，按中心定位并等比缩放到覆盖整个背景。
            let width = f64::from(rect.right - rect.left);
            let height = f64::from(rect.bottom - rect.top);
            let source_w = f64::from(wallpaper.width);
            let source_h = f64::from(wallpaper.height);
            let scale = (width / source_w).max(height / source_h);
            Self {
                wallpaper,
                rect,
                image_left: f64::from(rect.left) + (width - source_w * scale) / 2.0,
                image_top: f64::from(rect.top) + (height - source_h * scale) / 2.0,
                scale,
            }
        }

        /// 按取样位置读取背景像素。
        fn pixel(&self, x: i32, y: i32) -> Option<u32> {
            let rect = self.rect;
            if x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom {
                return None;
            }
            let wallpaper = self.wallpaper;
            let sx = ((f64::from(x) + 0.5 - self.image_left) / self.scale) as i32;
            let sy = ((f64::from(y) + 0.5 - self.image_top) / self.scale) as i32;
            let index = (sy.clamp(0, wallpaper.height - 1) * wallpaper.width
                + sx.clamp(0, wallpaper.width - 1)) as usize
                * 3;
            let rgb = &wallpaper.pixels[index..index + 3];
            Some(premul(rgb[0], rgb[1], rgb[2], 255))
        }
    }

    enum Outcome {
        Preview(String),
        Picked(String),
        Cancelled,
    }

    /// Windows 取色线程及其消息目标。停止会话时通知线程结束并回收线程句柄。
    pub struct Session {
        thread: JoinHandle<()>,
        thread_id: u32,
    }

    impl Session {
        /// 查询取色钩子线程是否已经退出，供新会话判断能否接管取色器。
        pub fn is_finished(&self) -> bool {
            self.thread.is_finished()
        }

        /// 向仍在运行的钩子线程投递退出消息并等待回收。该调用会阻塞，发送失败时写入日志。
        pub fn stop(self) {
            if !self.is_finished() {
                if let Err(error) =
                    unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) }
                {
                    log::warn!("Failed to stop the colour-picker thread: {error}");
                }
            }
            let _ = self.thread.join();
        }
    }

    struct HookSession {
        dc: isize,
        owner: isize,
        outcomes: Sender<Outcome>,
        thread_id: u32,
    }

    static ACTIVE: Mutex<Option<Arc<HookSession>>> = Mutex::new(None);
    static LATEST_CURSOR: Mutex<Option<(i32, i32, Instant)>> = Mutex::new(None);

    const WM_APP_UPDATE_LOUPE: u32 = 0x8001;

    #[derive(Default)]
    struct SampleGate {
        last_color: Option<String>,
        last_emit: Option<Instant>,
    }

    impl SampleGate {
        /// 过滤短时间内重复上报的颜色。
        fn accept(&mut self, color: &str, now: Instant) -> bool {
            let same_color = self.last_color.as_deref() == Some(color);
            let soon = self
                .last_emit
                .is_some_and(|last| now.duration_since(last) < PREVIEW_INTERVAL);

            if same_color && soon {
                return false;
            }

            self.last_color = Some(color.to_string());
            self.last_emit = Some(now);
            true
        }
    }

    static GATE: Mutex<SampleGate> = Mutex::new(SampleGate {
        last_color: None,
        last_emit: None,
    });

    /// 供屏幕捕获和分层放大镜绘制使用的 32 位 BGRA 位图。
    struct MagnifierWindow {
        hwnd: HWND,
        screen_dc: HDC,
        capture_dc: HDC,
        capture_bitmap: HBITMAP,
        capture_old: HGDIOBJ,
        capture_pixels: *mut u32,
        loupe_dc: HDC,
        loupe_bitmap: HBITMAP,
        loupe_old: HGDIOBJ,
        loupe_pixels: *mut u32,
        metrics: LoupeMetrics,
        palette: LoupePalette,
        wallpaper: Option<Wallpaper>,
        width: i32,
        height: i32,
        last_render: Instant,
    }

    /// 处理取色放大窗口消息。
    unsafe extern "system" fn loupe_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_NCHITTEST {
            return LRESULT(HTTRANSPARENT as isize);
        }
        unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
    }

    /// 为屏幕采样创建位图缓冲。
    fn create_dib(dc: HDC, width: i32, height: i32) -> Option<(HDC, HBITMAP, HGDIOBJ, *mut u32)> {
        let mem_dc = unsafe { CreateCompatibleDC(Some(dc)) };
        if mem_dc.is_invalid() {
            return None;
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height, // 负高度表示像素行自上而下排列。
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut c_void = null_mut();
        let bitmap =
            unsafe { CreateDIBSection(Some(mem_dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) }
                .ok()?;
        if bits.is_null() {
            let _ = unsafe { DeleteObject(bitmap.into()) };
            let _ = unsafe { DeleteDC(mem_dc) };
            return None;
        }
        let old = unsafe { SelectObject(mem_dc, bitmap.into()) };
        Some((mem_dc, bitmap, old, bits.cast::<u32>()))
    }

    impl MagnifierWindow {
        /// 创建放大窗口与采样设备上下文。
        fn create(
            screen_dc: HDC,
            palette: LoupePalette,
            wallpaper: Option<Wallpaper>,
        ) -> Option<Self> {
            let dpi = unsafe { GetDeviceCaps(Some(screen_dc), LOGPIXELSX) };
            let metrics = LoupeMetrics::new(dpi);
            let (width, height) = metrics.dimensions();

            let wc = WNDCLASSW {
                style: CS_HREDRAW | CS_VREDRAW,
                lpfnWndProc: Some(loupe_wnd_proc),
                lpszClassName: w!("MokidownColorMagnifier"),
                ..Default::default()
            };
            unsafe { RegisterClassW(&wc) };

            let hwnd = unsafe {
                CreateWindowExW(
                    WS_EX_TOPMOST
                        | WS_EX_TOOLWINDOW
                        | WS_EX_TRANSPARENT
                        | WS_EX_LAYERED
                        | WS_EX_NOACTIVATE,
                    w!("MokidownColorMagnifier"),
                    w!(""),
                    WS_POPUP,
                    0,
                    0,
                    width,
                    height,
                    None,
                    None,
                    None,
                    None,
                )
            }
            .ok()?;

            // 尝试从桌面捕获中排除放大镜，避免 BitBlt 取到放大镜自身的像素。
            let _ = unsafe { SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) };

            let (capture_dc, capture_bitmap, capture_old, capture_pixels) =
                create_dib(screen_dc, GRID_CELLS, GRID_CELLS)?;
            let Some((loupe_dc, loupe_bitmap, loupe_old, loupe_pixels)) =
                create_dib(screen_dc, width, height)
            else {
                unsafe {
                    SelectObject(capture_dc, capture_old);
                    let _ = DeleteObject(capture_bitmap.into());
                    let _ = DeleteDC(capture_dc);
                    let _ = DestroyWindow(hwnd);
                }
                return None;
            };

            let _ = unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };

            Some(Self {
                hwnd,
                screen_dc,
                capture_dc,
                capture_bitmap,
                capture_old,
                capture_pixels,
                loupe_dc,
                loupe_bitmap,
                loupe_old,
                loupe_pixels,
                metrics,
                palette,
                wallpaper,
                width,
                height,
                last_render: Instant::now() - MAGNIFIER_INTERVAL,
            })
        }

        /// 按光标位置重绘放大镜并返回采样色。
        fn update(&mut self, x: i32, y: i32, force: bool) -> Option<String> {
            let now = Instant::now();
            if !force && now.duration_since(self.last_render) < MAGNIFIER_INTERVAL {
                return None;
            }
            self.last_render = now;

            // 以光标坐标为中心截取放大镜所需的桌面区域。
            let ok = unsafe {
                BitBlt(
                    self.capture_dc,
                    0,
                    0,
                    GRID_CELLS,
                    GRID_CELLS,
                    Some(self.screen_dc),
                    x - GRID_HALF,
                    y - GRID_HALF,
                    SRCCOPY,
                )
            };
            if ok.is_err() {
                return None;
            }

            let src = unsafe {
                std::slice::from_raw_parts(self.capture_pixels, (GRID_CELLS * GRID_CELLS) as usize)
            };
            let center_bgra = src[(GRID_HALF * GRID_CELLS + GRID_HALF) as usize];
            let r = ((center_bgra >> 16) & 0xff) as u8;
            let g = ((center_bgra >> 8) & 0xff) as u8;
            let b = (center_bgra & 0xff) as u8;
            let hex = format!("#{r:02x}{g:02x}{b:02x}");

            let dst = unsafe {
                std::slice::from_raw_parts_mut(
                    self.loupe_pixels,
                    (self.width * self.height) as usize,
                )
            };
            let bounds = monitor_bounds(x, y);
            let offset = self.metrics.pixels(18);
            let (wx, wy) = place_loupe(x, y, self.width, self.height, offset, bounds);
            let wallpaper = self.wallpaper.as_ref().and_then(Wallpaper::viewport);

            render_loupe_frame(
                &mut PixelCanvas {
                    dst,
                    w: self.width,
                    h: self.height,
                },
                self.metrics,
                self.palette,
                src,
                (r, g, b),
                &hex,
                |px, py| {
                    wallpaper
                        .as_ref()
                        .and_then(|image| image.pixel(wx + px, wy + py))
                },
            );

            let dst_pt = POINT { x: wx, y: wy };
            let src_pt = POINT { x: 0, y: 0 };
            let size = SIZE {
                cx: self.width,
                cy: self.height,
            };
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };

            let _ = unsafe {
                UpdateLayeredWindow(
                    self.hwnd,
                    None,
                    Some(&dst_pt),
                    Some(&size),
                    Some(self.loupe_dc),
                    Some(&src_pt),
                    Default::default(),
                    Some(&blend),
                    ULW_ALPHA,
                )
            };

            Some(hex)
        }
    }

    impl Drop for MagnifierWindow {
        /// 恢复原位图并释放图形资源。
        fn drop(&mut self) {
            unsafe {
                SelectObject(self.capture_dc, self.capture_old);
                let _ = DeleteObject(self.capture_bitmap.into());
                let _ = DeleteDC(self.capture_dc);

                SelectObject(self.loupe_dc, self.loupe_old);
                let _ = DeleteObject(self.loupe_bitmap.into());
                let _ = DeleteDC(self.loupe_dc);

                let _ = DestroyWindow(self.hwnd);
                let _ = UnregisterClassW(w!("MokidownColorMagnifier"), None);
            }
        }
    }

    /// 取得当前位置所在屏幕的边界。
    fn monitor_bounds(x: i32, y: i32) -> RECT {
        let monitor = unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST) };
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
            info.rcMonitor
        } else {
            RECT {
                left: 0,
                top: 0,
                right: 1920,
                bottom: 1080,
            }
        }
    }

    /// 在屏幕边缘翻转放大镜位置。
    fn place_loupe(
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        offset: i32,
        bounds: RECT,
    ) -> (i32, i32) {
        let margin = 8;
        let mut left = x + offset;
        if left + width + margin > bounds.right {
            left = x - offset - width;
        }
        left = left.clamp(
            bounds.left + margin,
            (bounds.right - width - margin).max(bounds.left + margin),
        );

        let mut top = y + offset;
        if top + height + margin > bounds.bottom {
            top = y - offset - height;
        }
        top = top.clamp(
            bounds.top + margin,
            (bounds.bottom - height - margin).max(bounds.top + margin),
        );

        (left, top)
    }

    /// 将颜色通道乘以透明度。
    #[inline]
    fn premul(r: u8, g: u8, b: u8, a: u8) -> u32 {
        let alpha = u32::from(a);
        let pr = (u32::from(r) * alpha + 127) / 255;
        let pg = (u32::from(g) * alpha + 127) / 255;
        let pb = (u32::from(b) * alpha + 127) / 255;
        (alpha << 24) | (pr << 16) | (pg << 8) | pb
    }

    struct PixelCanvas<'a> {
        dst: &'a mut [u32],
        w: i32,
        h: i32,
    }

    #[derive(Clone, Copy)]
    struct LoupeMetrics {
        dpi: i32,
        cell_px: i32,
        footer_h: i32,
    }

    impl LoupeMetrics {
        /// 按显示密度缩放取色器的逻辑尺寸。
        fn new(dpi: i32) -> Self {
            let dpi = dpi.clamp(96, 288);
            let pixels = |logical| (logical * dpi + 48) / 96;
            Self {
                dpi,
                cell_px: pixels(6),
                footer_h: pixels(20),
            }
        }

        /// 把逻辑长度换算成设备像素。
        fn pixels(self, logical: i32) -> i32 {
            (logical * self.dpi + 48) / 96
        }

        /// 计算放大镜实际宽高。
        fn dimensions(self) -> (i32, i32) {
            let edge = self.pixels(1);
            let width = GRID_CELLS * self.cell_px + 2 * edge;
            (width, width + self.footer_h + edge)
        }
    }

    /// 判断像素是否位于圆角区域内。
    fn within_rounded_rect(x: i32, y: i32, w: i32, h: i32, radius: i32) -> bool {
        let dx = (radius - x.min(w - 1 - x)).max(0);
        let dy = (radius - y.min(h - 1 - y)).max(0);
        dx * dx + dy * dy <= radius * radius
    }

    impl PixelCanvas<'_> {
        /// 填充圆角背景的可见像素。
        fn fill_rounded_rect(
            &mut self,
            rx: i32,
            ry: i32,
            rw: i32,
            rh: i32,
            radius: i32,
            color: (u8, u8, u8, u8),
        ) {
            let pixel = premul(color.0, color.1, color.2, color.3);
            let r = radius.min(rw / 2).min(rh / 2).max(0);
            for py in ry.max(0)..(ry + rh).min(self.h) {
                for px in rx.max(0)..(rx + rw).min(self.w) {
                    if within_rounded_rect(px - rx, py - ry, rw, rh, r) {
                        self.dst[(py * self.w + px) as usize] = pixel;
                    }
                }
            }
        }

        /// 完成当前帧的像素处理。
        fn finish_frame(&mut self, radius: i32, stroke: i32, divider_y: i32, border: u32) {
            let inner_w = self.w - 2 * stroke;
            let inner_h = self.h - 2 * stroke;
            for y in 0..self.h {
                for x in 0..self.w {
                    let pixel = &mut self.dst[(y * self.w + x) as usize];
                    if !within_rounded_rect(x, y, self.w, self.h, radius) {
                        *pixel = 0;
                    } else if (divider_y..divider_y + stroke).contains(&y)
                        || !within_rounded_rect(
                            x - stroke,
                            y - stroke,
                            inner_w,
                            inner_h,
                            radius - stroke,
                        )
                    {
                        *pixel = border;
                    }
                }
            }
        }

        /// 为选中的取样位置描边。
        fn stroke_rect(&mut self, rx: i32, ry: i32, rw: i32, rh: i32, thickness: i32, pixel: u32) {
            for py in ry.max(0)..(ry + rh).min(self.h) {
                for px in rx.max(0)..(rx + rw).min(self.w) {
                    let on_edge = px < rx + thickness
                        || px >= rx + rw - thickness
                        || py < ry + thickness
                        || py >= ry + rh - thickness;
                    if on_edge {
                        self.dst[(py * self.w + px) as usize] = pixel;
                    }
                }
            }
        }

        /// 在像素缓冲中绘制颜色文本。
        fn draw_text(&mut self, start_x: i32, start_y: i32, pixel_size: i32, text: &str) {
            let step = 6 * pixel_size;
            for (idx, ch) in text.chars().enumerate() {
                let glyph = glyph_for_char(ch);
                let gx = start_x + idx as i32 * step;
                for (row, bits) in glyph.iter().enumerate() {
                    for col in 0..5 {
                        if (bits >> (4 - col)) & 1 == 1 {
                            let bx = gx + col * pixel_size;
                            let by = start_y + row as i32 * pixel_size;
                            for sy in 0..pixel_size {
                                for sx in 0..pixel_size {
                                    let px = bx + sx;
                                    let py = by + sy;
                                    if px >= 0 && px < self.w && py >= 0 && py < self.h {
                                        let pixel = &mut self.dst[(py * self.w + px) as usize];
                                        *pixel = if is_light(*pixel) {
                                            premul(35, 43, 54, 255)
                                        } else {
                                            premul(242, 244, 248, 255)
                                        };
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    /// 按亮度判断文字所需的对比色。
    fn is_light(pixel: u32) -> bool {
        let red = (pixel >> 16) & 0xff;
        let green = (pixel >> 8) & 0xff;
        let blue = pixel & 0xff;
        299 * red + 587 * green + 114 * blue >= 150_000
    }

    /// 查找颜色字符的点阵字形。
    fn glyph_for_char(ch: char) -> [u8; 7] {
        match ch {
            '#' => [
                0b01010, 0b01010, 0b11111, 0b01010, 0b11111, 0b01010, 0b01010,
            ],
            '0' => [
                0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110,
            ],
            '1' => [
                0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
            ],
            '2' => [
                0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111,
            ],
            '3' => [
                0b01110, 0b10001, 0b00001, 0b00110, 0b00001, 0b10001, 0b01110,
            ],
            '4' => [
                0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010,
            ],
            '5' => [
                0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110,
            ],
            '6' => [
                0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110,
            ],
            '7' => [
                0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000,
            ],
            '8' => [
                0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110,
            ],
            '9' => [
                0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100,
            ],
            'a' | 'A' => [
                0b00000, 0b00000, 0b01110, 0b00001, 0b01111, 0b10001, 0b01111,
            ],
            'b' | 'B' => [
                0b10000, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b11110,
            ],
            'c' | 'C' => [
                0b00000, 0b00000, 0b01110, 0b10001, 0b10000, 0b10001, 0b01110,
            ],
            'd' | 'D' => [
                0b00001, 0b00001, 0b01111, 0b10001, 0b10001, 0b10001, 0b01111,
            ],
            'e' | 'E' => [
                0b00000, 0b00000, 0b01110, 0b10001, 0b11111, 0b10000, 0b01110,
            ],
            'f' | 'F' => [
                0b00110, 0b01001, 0b01000, 0b11110, 0b01000, 0b01000, 0b01000,
            ],
            _ => [0; 7],
        }
    }

    /// 合成放大像素、中心框与色值文字。
    fn render_loupe_frame(
        canvas: &mut PixelCanvas<'_>,
        metrics: LoupeMetrics,
        palette: LoupePalette,
        src: &[u32],
        center_rgb: (u8, u8, u8),
        hex: &str,
        mut wallpaper_pixel: impl FnMut(i32, i32) -> Option<u32>,
    ) {
        let width = canvas.w;
        let LoupeMetrics {
            cell_px, footer_h, ..
        } = metrics;
        let stroke = metrics.pixels(1);
        canvas.dst.fill(0);

        let grid_px = GRID_CELLS * cell_px;
        // 让像素网格贴合内框，避免放大区域与边框之间留白。
        let gx0 = stroke;
        let gy0 = stroke;

        // 用略暗于采样色的 1 像素网格线分隔放大后的像素单元。
        for cy in 0..GRID_CELLS {
            for cx in 0..GRID_CELLS {
                let raw = src[(cy * GRID_CELLS + cx) as usize];
                let pr = ((raw >> 16) & 0xff) as u8;
                let pg = ((raw >> 8) & 0xff) as u8;
                let pb = (raw & 0xff) as u8;
                let cell_color = premul(pr, pg, pb, 255);
                let grid_line = premul(
                    pr.saturating_sub(24),
                    pg.saturating_sub(24),
                    pb.saturating_sub(24),
                    255,
                );
                let px_start = gx0 + cx * cell_px;
                let py_start = gy0 + cy * cell_px;
                for dy in 0..cell_px {
                    for dx in 0..cell_px {
                        let px = px_start + dx;
                        let py = py_start + dy;
                        let is_grid = (dx == 0 && cx > 0) || (dy == 0 && cy > 0);
                        canvas.dst[(py * width + px) as usize] =
                            if is_grid { grid_line } else { cell_color };
                    }
                }
            }
        }

        // 用准星标出网格中心实际参与取色的像素。
        let cx0 = gx0 + GRID_HALF * cell_px;
        let cy0 = gy0 + GRID_HALF * cell_px;
        canvas.stroke_rect(
            cx0 - stroke,
            cy0 - stroke,
            cell_px + 2 * stroke,
            cell_px + 2 * stroke,
            stroke,
            premul(18, 20, 24, 255),
        );
        canvas.stroke_rect(
            cx0,
            cy0,
            cell_px,
            cell_px,
            stroke,
            premul(255, 255, 255, 255),
        );

        // 网格下方沿用同一外框，与网格共用一条分隔线。
        let divider_y = gy0 + grid_px;
        let footer_y = divider_y + stroke;
        let [r, g, b] = palette.surface;
        let theme_bg = premul(r, g, b, 255);
        for y in footer_y..footer_y + footer_h {
            for x in stroke..width - stroke {
                canvas.dst[(y * width + x) as usize] = wallpaper_pixel(x, y).unwrap_or(theme_bg);
            }
        }

        let inset = metrics.pixels(4);
        let gap = metrics.pixels(4);
        let swatch_size = metrics.pixels(12);
        let font_px = metrics
            .pixels(2)
            .min((width - 2 * inset - gap - swatch_size) / (6 * hex.len() as i32))
            .max(1);
        let text_w = (hex.len() as i32 * 6 - 1) * font_px;
        let swatch_x = (width - swatch_size - gap - text_w) / 2;
        let swatch_y = footer_y + (footer_h - swatch_size) / 2;
        canvas.fill_rounded_rect(
            swatch_x,
            swatch_y,
            swatch_size,
            swatch_size,
            metrics.pixels(3),
            (center_rgb.0, center_rgb.1, center_rgb.2, 255),
        );

        let text_x = swatch_x + swatch_size + gap;
        let text_y = footer_y + (footer_h - 7 * font_px) / 2;
        canvas.draw_text(text_x, text_y, font_px, hex);
        let [r, g, b] = palette.border;
        canvas.finish_frame(metrics.pixels(5), stroke, divider_y, premul(r, g, b, 255));
    }

    /// 启动取色事件转发线程和 Windows 鼠标钩子线程，等待钩子报告就绪后返回会话句柄。
    /// 壁纸解码失败时省略背景。窗口句柄无效、线程启动失败或钩子未就绪便退出时返回错误。
    pub fn start(
        app: &AppHandle,
        window: &WebviewWindow,
        session_id: &str,
        palette: LoupePalette,
        wallpaper: Option<LoupeWallpaper>,
    ) -> Result<Session, String> {
        let (outcomes, receiver) = mpsc::channel::<Outcome>();
        let (ready, readiness) = mpsc::channel::<Result<u32, String>>();
        let owner = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
        let wallpaper = wallpaper.and_then(|image| Wallpaper::decode(owner, image));

        let emitter_app = app.clone();
        let owner_label = window.label().to_string();
        let session_id = session_id.to_string();
        let emitter = thread::Builder::new()
            .name("color-pick-emit".to_string())
            .spawn(move || emit_loop(&emitter_app, &owner_label, &session_id, receiver))
            .map_err(|error| format!("could not start the colour-picker emitter: {error}"))?;

        let hook_outcomes = outcomes.clone();
        let thread = thread::Builder::new()
            .name("color-pick-hook".to_string())
            .spawn(move || run(hook_outcomes, ready, emitter, owner, palette, wallpaper))
            .map_err(|error| format!("could not start the mouse hook: {error}"))?;

        match readiness.recv() {
            Ok(Ok(thread_id)) => Ok(Session { thread, thread_id }),
            Ok(Err(message)) => {
                let _ = thread.join();
                Err(message)
            }
            Err(error) => {
                let _ = thread.join();
                Err(format!(
                    "the mouse hook thread stopped before it was ready: {error}"
                ))
            }
        }
    }

    /// 检查发起取色的窗口是否仍活动。
    fn owner_is_active(owner: isize) -> bool {
        let window = HWND(owner as *mut c_void);
        unsafe {
            GetForegroundWindow() == window
                && IsWindowVisible(window).as_bool()
                && !IsIconic(window).as_bool()
        }
    }

    /// 启动原生屏幕取色会话。
    fn run(
        outcomes: Sender<Outcome>,
        ready: Sender<Result<u32, String>>,
        emitter: JoinHandle<()>,
        owner: isize,
        palette: LoupePalette,
        wallpaper: Option<Wallpaper>,
    ) {
        let dc = unsafe { GetDC(None) };
        if dc.is_invalid() {
            let _ = ready.send(Err("could not open the screen device context".to_string()));
            return;
        }

        let mut magnifier = if owner_is_active(owner) {
            MagnifierWindow::create(dc, palette, wallpaper)
        } else {
            None
        };
        let thread_id = unsafe { GetCurrentThreadId() };

        if let Ok(mut slot) = ACTIVE.lock() {
            *slot = Some(Arc::new(HookSession {
                dc: dc.0 as isize,
                owner,
                outcomes: outcomes.clone(),
                thread_id,
            }));
        }

        let hook = match unsafe { SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook), None, 0) } {
            Ok(hook) => hook,
            Err(error) => {
                if let Ok(mut slot) = ACTIVE.lock() {
                    *slot = None;
                }
                drop(magnifier);
                unsafe { ReleaseDC(None, dc) };
                let _ = ready.send(Err(format!("could not install the mouse hook: {error}")));
                return;
            }
        };

        // 首帧直接在当前指针位置显示放大镜，无需等待鼠标移动。
        let mut initial_pt = POINT::default();
        if unsafe { GetCursorPos(&mut initial_pt) }.is_ok() {
            if let Some(hex) = magnifier
                .as_mut()
                .and_then(|loupe| loupe.update(initial_pt.x, initial_pt.y, true))
            {
                let _ = outcomes.send(Outcome::Preview(hex));
            }
        }

        let timer = unsafe { SetTimer(None, 0, CANCEL_TICK_MS, None) };
        let _ = ready.send(Ok(thread_id));

        let mut message = MSG::default();
        loop {
            let result = unsafe { GetMessageW(&mut message, None, 0, 0) };
            if result.0 <= 0 {
                break;
            }

            if message.message == WM_APP_UPDATE_LOUPE {
                if let Ok(latest) = LATEST_CURSOR.lock() {
                    if let (Some(pos), Some(loupe)) = (*latest, magnifier.as_mut()) {
                        loupe.update(pos.0, pos.1, false);
                    }
                }
            } else if message.message == WM_TIMER && (escape_pressed() || !owner_is_active(owner)) {
                let _ = outcomes.send(Outcome::Cancelled);
                break;
            } else {
                unsafe {
                    DefWindowProcW(
                        message.hwnd,
                        message.message,
                        message.wParam,
                        message.lParam,
                    )
                };
            }
        }

        let _ = unsafe { UnhookWindowsHookEx(hook) };
        if timer != 0 {
            let _ = unsafe { KillTimer(None, timer) };
        }
        drop(magnifier);
        unsafe { ReleaseDC(None, dc) };

        if let Ok(mut slot) = ACTIVE.lock() {
            *slot = None;
        }
        drop(outcomes);

        let _ = emitter.join();
    }

    /// 循环取样并向前端发送颜色变化。
    fn emit_loop(app: &AppHandle, owner: &str, session_id: &str, receiver: Receiver<Outcome>) {
        while let Ok(outcome) = receiver.recv() {
            let (event, color) = match outcome {
                Outcome::Preview(color) => ("color-picker:preview", Some(color)),
                Outcome::Picked(color) => ("color-picker:picked", Some(color)),
                Outcome::Cancelled => ("color-picker:cancelled", None),
            };
            let payload = serde_json::json!({ "sessionId": session_id, "color": color });
            if let Err(error) = app.emit_to(owner, event, payload) {
                log::warn!("Failed to emit the colour-picker event {event}: {error}");
            }
            if event != "color-picker:preview" {
                break;
            }
        }
    }

    /// 拦截选色或取消的鼠标操作。
    unsafe extern "system" fn mouse_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code < 0 {
            return unsafe { CallNextHookEx(None, code, wparam, lparam) };
        }

        let session = ACTIVE
            .lock()
            .ok()
            .and_then(|slot| slot.as_ref().map(Arc::clone));

        let Some(session) = session else {
            return unsafe { CallNextHookEx(None, code, wparam, lparam) };
        };
        if !owner_is_active(session.owner) {
            let _ = session.outcomes.send(Outcome::Cancelled);
            request_exit(session.thread_id);
            return unsafe { CallNextHookEx(None, code, wparam, lparam) };
        }

        let info = unsafe { &*(lparam.0 as *const MSLLHOOKSTRUCT) };
        let point: POINT = info.pt;

        match wparam.0 as u32 {
            WM_MOUSEMOVE => {
                let now = Instant::now();
                let mut should_post = false;
                if let Ok(mut latest) = LATEST_CURSOR.lock() {
                    let moved = latest.is_none_or(|prev| {
                        prev.0 != point.x
                            || prev.1 != point.y
                            || now.duration_since(prev.2) >= MAGNIFIER_INTERVAL
                    });
                    if moved {
                        *latest = Some((point.x, point.y, now));
                        should_post = true;
                    }
                }
                if should_post {
                    let _ = unsafe {
                        PostThreadMessageW(
                            session.thread_id,
                            WM_APP_UPDATE_LOUPE,
                            WPARAM(0),
                            LPARAM(0),
                        )
                    };
                }
                if let Some(color) = read_color(session.dc, point.x, point.y) {
                    let accepted = GATE
                        .lock()
                        .map(|mut gate| gate.accept(&color, now))
                        .unwrap_or(true);

                    if accepted {
                        let _ = session.outcomes.send(Outcome::Preview(color));
                    }
                }
            }
            WM_LBUTTONDOWN => {
                let verdict = match read_color(session.dc, point.x, point.y) {
                    Some(color) => Outcome::Picked(color),
                    None => Outcome::Cancelled,
                };
                let _ = session.outcomes.send(verdict);
                request_exit(session.thread_id);
                return LRESULT(1);
            }
            WM_RBUTTONDOWN => {
                let _ = session.outcomes.send(Outcome::Cancelled);
                request_exit(session.thread_id);
                return LRESULT(1);
            }
            _ => {}
        }

        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }

    /// 读取指定屏幕坐标的颜色。
    fn read_color(dc: isize, x: i32, y: i32) -> Option<String> {
        let pixel = unsafe { GetPixel(HDC(dc as *mut _), x, y) };
        if pixel.0 == CLR_INVALID {
            None
        } else {
            Some(to_hex(pixel.0))
        }
    }

    /// 将系统色值转换为十六进制 RGB。
    fn to_hex(pixel: u32) -> String {
        format!(
            "#{:02x}{:02x}{:02x}",
            pixel & 0xff,
            (pixel >> 8) & 0xff,
            (pixel >> 16) & 0xff
        )
    }

    /// 判断用户是否按下退出键。
    fn escape_pressed() -> bool {
        let state = unsafe { GetAsyncKeyState(VK_ESCAPE.0 as i32) };
        (state as u16 & 0x8000) != 0
    }

    /// 通知取色循环结束。
    fn request_exit(thread_id: u32) {
        let _ = unsafe { PostThreadMessageW(thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) };
    }

    #[cfg(test)]
    mod tests {
        use super::{
            glyph_for_char, place_loupe, premul, render_loupe_frame, to_hex, LoupeMetrics,
            LoupePalette, PixelCanvas, SampleGate, Wallpaper, WallpaperViewport, GRID_CELLS,
            GRID_HALF,
        };
        use std::time::{Duration, Instant};
        use windows::Win32::Foundation::RECT;

        /// 验证系统颜色按 RGB 顺序输出。
        #[test]
        fn formats_colorrefs_in_rgb_order() {
            assert_eq!(to_hex(0x0000ff), "#ff0000");
            assert_eq!(to_hex(0x336699), "#996633");
        }

        /// 验证相同颜色只上报一次。
        #[test]
        fn gate_reports_a_colour_once() {
            let mut gate = SampleGate::default();
            let now = Instant::now();
            assert!(gate.accept("#102030", now));
            assert!(!gate.accept("#102030", now + Duration::from_millis(1)));
            assert!(gate.accept("#102030", now + Duration::from_millis(40)));
        }

        /// 验证颜色变化立即上报。
        #[test]
        fn gate_reports_a_colour_change_at_once() {
            let mut gate = SampleGate::default();
            let start = Instant::now();
            assert!(gate.accept("#000000", start));
            assert!(gate.accept("#ffffff", start + Duration::from_millis(5)));
            assert!(!gate.accept("#ffffff", start + Duration::from_millis(8)));
            assert!(gate.accept("#ffffff", start + Duration::from_millis(30)));
        }

        /// 验证浮窗不会越过屏幕边缘。
        #[test]
        fn flips_loupe_away_from_monitor_edges() {
            let bounds = RECT {
                left: 0,
                top: 0,
                right: 1920,
                bottom: 1080,
            };
            assert_eq!(place_loupe(100, 100, 150, 180, 22, bounds), (122, 122));
            assert_eq!(place_loupe(1880, 1040, 150, 180, 22, bounds), (1708, 838));
        }

        /// 验证放大区域与十六进制字形的绘制。
        #[test]
        fn renders_magnifier_pixels_and_hex_glyphs() {
            let src = vec![0x004091ff_u32; (GRID_CELLS * GRID_CELLS) as usize];
            let metrics = LoupeMetrics::new(96);
            let (w, h) = metrics.dimensions();
            let mut dst = vec![0; (w * h) as usize];
            let wallpaper = Wallpaper {
                owner: 0,
                width: 1,
                height: 1,
                pixels: vec![200, 220, 240],
            };
            let viewport = WallpaperViewport::new(
                &wallpaper,
                RECT {
                    left: 0,
                    top: 0,
                    right: 45,
                    bottom: h,
                },
            );
            assert_ne!(glyph_for_char('#'), [0; 7]);
            assert_ne!(glyph_for_char('f'), [0; 7]);
            let grid_start = metrics.pixels(1);
            let center = grid_start + metrics.cell_px * GRID_HALF + metrics.cell_px / 2;
            let divider = grid_start + GRID_CELLS * metrics.cell_px;
            let dark = LoupePalette {
                surface: [30, 30, 30],
                border: [49, 71, 102],
            };
            for palette in [LoupePalette::default(), dark] {
                render_loupe_frame(
                    &mut PixelCanvas {
                        dst: &mut dst,
                        w,
                        h,
                    },
                    metrics,
                    palette,
                    &src,
                    (0x40, 0x91, 0xff),
                    "#4091ff",
                    |x, y| viewport.pixel(x, y),
                );
                let pixel = |x, y| dst[(y * w + x) as usize];
                let [r, g, b] = palette.surface;
                let surface = premul(r, g, b, 255);
                let [r, g, b] = palette.border;
                let border = premul(r, g, b, 255);
                assert_eq!(pixel(center, center), premul(0x40, 0x91, 0xff, 255));
                assert_eq!(pixel(grid_start, center), premul(0x40, 0x91, 0xff, 255));
                assert_eq!(pixel(center, divider - 1), premul(0x40, 0x91, 0xff, 255));
                assert_eq!(pixel(44, h - 5), premul(200, 220, 240, 255));
                assert_eq!(pixel(45, h - 5), surface);
                assert_eq!(pixel(center, divider + 1), premul(200, 220, 240, 255));
                assert_eq!(pixel(0, 0), 0);
                assert_eq!(pixel(center, 0), border);
                assert_eq!(pixel(0, center), border);
                assert_eq!(pixel(w - 1, divider + 5), border);
                assert!((0..w).all(|x| pixel(x, divider) == border));
                assert_eq!(pixel(center, h - 1), border);
            }
        }

        /// 验证壁纸按窗口居中裁切。
        #[test]
        fn centers_and_crops_wallpaper_to_the_window() {
            let wallpaper = Wallpaper {
                owner: 0,
                width: 4,
                height: 1,
                pixels: vec![255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255],
            };
            let viewport = WallpaperViewport::new(
                &wallpaper,
                RECT {
                    left: -20,
                    top: 10,
                    right: -16,
                    bottom: 12,
                },
            );
            assert_eq!(viewport.pixel(-20, 10), Some(premul(0, 255, 0, 255)));
            assert_eq!(viewport.pixel(-17, 11), Some(premul(0, 0, 255, 255)));
            assert_eq!(viewport.pixel(-21, 10), None);
            assert_eq!(viewport.pixel(-16, 10), None);
        }

        /// 验证常用缩放下的浮窗大小。
        #[test]
        fn keeps_the_loupe_compact_at_common_display_scales() {
            assert_eq!(LoupeMetrics::new(96).dimensions(), (80, 101));
            assert_eq!(LoupeMetrics::new(144).dimensions(), (121, 153));
            assert_eq!(LoupeMetrics::new(192).dimensions(), (160, 202));
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{LoupePalette, LoupeWallpaper};
    use tauri::{AppHandle, WebviewWindow};

    /// 非 Windows 平台的占位会话，保持取色命令和清理路径可跨平台编译。
    pub struct Session;

    impl Session {
        /// 不支持原生取色的平台没有后台任务，始终视为已结束。
        pub fn is_finished(&self) -> bool {
            true
        }

        /// 与原生会话共用清理接口，此平台无需释放取色资源。
        pub fn stop(self) {}
    }

    /// 当前平台没有原生屏幕取色实现，直接返回不支持错误，不创建会话。
    pub fn start(
        _app: &AppHandle,
        _window: &WebviewWindow,
        _session_id: &str,
        _palette: LoupePalette,
        _wallpaper: Option<LoupeWallpaper>,
    ) -> Result<Session, String> {
        Err("Screen colour sampling is unavailable on this platform".to_string())
    }
}
