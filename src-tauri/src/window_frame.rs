use tauri::{WebviewWindow, Wry};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_TRANSITIONS_FORCEDISABLED,
    DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromRect, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongW, GetWindowRect, IsZoomed, GWL_STYLE, SWP_NOMOVE, SWP_NOSIZE, WINDOWPOS,
    WM_NCDESTROY, WM_WINDOWPOSCHANGING, WS_THICKFRAME,
};

const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;

/// 将最大化窗口限制在可用工作区。
unsafe fn keep_maximized_window_in_work_area(hwnd: HWND, position: &mut WINDOWPOS) {
    // Tao 在全屏时移除 WS_THICKFRAME。全屏、常规移动和大小调整均交给 Windows
    // 处理，包括仅改变窗口 Z 顺序的操作。
    if position.flags.contains(SWP_NOSIZE)
        || !IsZoomed(hwnd).as_bool()
        || GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_THICKFRAME.0 == 0
    {
        return;
    }

    let (left, top) = if position.flags.contains(SWP_NOMOVE) {
        let mut current = RECT::default();
        if GetWindowRect(hwnd, &mut current).is_err() {
            return;
        }
        (current.left, current.top)
    } else {
        (position.x, position.y)
    };
    let proposed = RECT {
        left,
        top,
        right: left + position.cx,
        bottom: top + position.cy,
    };
    // 按新的窗口矩形确定目标显示器。最大化或跨屏移动时，目标显示器可能与当前显示器不同。
    let monitor = MonitorFromRect(&proposed, MONITOR_DEFAULTTONEAREST);
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !GetMonitorInfoW(monitor, &mut info).as_bool() || info.rcWork == info.rcMonitor {
        return;
    }

    // Tao 已限制 WebView 的客户区，外层窗口（HWND）也要避开任务栏预留区域，
    // 否则该区域可能被绘成黑色。
    let work = info.rcWork;
    let x = proposed.left.max(work.left);
    let y = proposed.top.max(work.top);
    let width = proposed.right.min(work.right) - x;
    let height = proposed.bottom.min(work.bottom) - y;
    if width <= 0 || height <= 0 {
        return;
    }
    if x != left || y != top {
        position.flags &= !SWP_NOMOVE;
        position.x = x;
        position.y = y;
    }
    position.cx = width;
    position.cy = height;
}

/// 处理无边框窗口的系统消息。
unsafe extern "system" fn window_frame_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    subclass_id: usize,
    _: usize,
) -> LRESULT {
    if message == WM_NCDESTROY {
        let _ = RemoveWindowSubclass(hwnd, Some(window_frame_proc), subclass_id);
    }
    let result = DefSubclassProc(hwnd, message, wparam, lparam);
    if message == WM_WINDOWPOSCHANGING && lparam.0 != 0 {
        keep_maximized_window_in_work_area(hwnd, &mut *(lparam.0 as *mut WINDOWPOS));
    }
    result
}

/// 在主线程配置 Windows 窗框。不透明窗口使用系统圆角和过渡，最大化时避开任务栏。
/// 透明阅读窗口保留自身的展开动画。系统不支持的外观设置可跳过。
pub(crate) fn configure(window: &WebviewWindow<Wry>, opaque: bool) {
    let frame_window = window.clone();
    if let Err(error) = window.run_on_main_thread(move || unsafe {
        let Ok(hwnd) = frame_window.hwnd() else {
            return;
        };
        let set_attribute = |attribute, value: u32| {
            DwmSetWindowAttribute(
                hwnd,
                attribute,
                std::ptr::addr_of!(value).cast(),
                std::mem::size_of::<u32>() as u32,
            )
        };
        // 不透明窗口使用系统的最大化和还原动画。半透明阅读器已有从标签展开的动画。
        let _ = set_attribute(DWMWA_TRANSITIONS_FORCEDISABLED, u32::from(!opaque));
        let _ = set_attribute(DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE);
        if opaque {
            // DWM 为圆角做抗锯齿处理，窗口最大化或贴靠时自动改用直角。
            let _ = set_attribute(DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND.0 as u32);
            if !SetWindowSubclass(hwnd, Some(window_frame_proc), 0, 0).as_bool() {
                log::warn!("Could not install the window work-area handler");
            }
        }
    }) {
        log::warn!("Could not configure the window frame: {error}");
    }
}
