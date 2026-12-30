use tauri::{plugin, Wry};
#[cfg(windows)]
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller, ICoreWebView2Settings3, ICoreWebView2Settings4,
    ICoreWebView2Settings5, ICoreWebView2Settings6,
};
#[cfg(windows)]
use windows::core::{Interface, Result, HSTRING};

/// 保留 Wry 默认禁用的功能和自动播放策略，同时关闭 DirectComposition。
/// 这可避免 Windows 11 最大化后，桌面窗口管理器切换显示平面时短暂闪白。
#[cfg(windows)]
pub(crate) const WINDOWS_BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --disable-direct-composition";

/// 按名称返回 Windows 调试版的 WebView2 数据目录，避免开发环境与已安装版本共享浏览器状态。
#[cfg(all(windows, debug_assertions))]
pub(crate) fn development_profile(name: &str) -> std::path::PathBuf {
    crate::development_cache_dir().join("webview2").join(name)
}

/// 统一设置 Windows 浏览器参数、主窗口重载清理和调试数据目录。其他平台原样返回。
pub(crate) fn app_window<'a, M: tauri::Manager<Wry>>(
    builder: tauri::WebviewWindowBuilder<'a, Wry, M>,
) -> tauri::WebviewWindowBuilder<'a, Wry, M> {
    #[cfg(windows)]
    let builder = builder
        .additional_browser_args(WINDOWS_BROWSER_ARGS)
        .on_page_load(|window, payload| {
            // 最后一次前端卸载消息可能随页面一起被丢弃。启动和从阅读器重建的主窗口
            // 都要在新页面加载前回收旧的原生子窗口。独立阅读器刷新不应打断主窗口。
            if window.label() == "main"
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
            {
                crate::native_web_preview::stop_all();
            }
        });
    #[cfg(all(windows, debug_assertions))]
    let builder = builder.data_directory(development_profile("editor"));
    builder
}

/// 调整 Windows 宿主和 WebView 容器的重绘策略，在窗口大小变化时先更新容器，避免裁切新帧或闪白。
/// 无法安装消息处理程序时只记录警告，窗口仍可继续使用。
#[cfg(windows)]
pub(crate) fn prepare_editor_resize(window: &tauri::WebviewWindow<Wry>) {
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassLongW, GetClientRect, GetParent, GetWindowLongW, IsWindowVisible, SetClassLongW,
        SetWindowLongW, SetWindowPos, CS_HREDRAW, CS_VREDRAW, GCL_STYLE, GWL_STYLE, SIZE_MINIMIZED,
        STYLESTRUCT, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOREDRAW, SWP_NOZORDER, WM_ERASEBKGND,
        WM_NCDESTROY, WM_SIZE, WM_STYLECHANGING, WS_CLIPCHILDREN,
    };

    /// 先调整容器再更新网页尺寸。
    unsafe extern "system" fn resize_container_first(
        host: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        subclass_id: usize,
        container: usize,
    ) -> LRESULT {
        let container = HWND(container as *mut _);
        if message == WM_STYLECHANGING && wparam.0 as i32 == GWL_STYLE.0 && lparam.0 != 0 {
            // tao 更新窗口样式（如切换全屏）时保留 WS_CLIPCHILDREN，
            // 避免父窗口处理 WM_ERASEBKGND 时覆盖 WebView 子窗口的画面。
            let styles = &mut *(lparam.0 as *mut STYLESTRUCT);
            styles.styleNew |= WS_CLIPCHILDREN.0;
        } else if message == WM_ERASEBKGND {
            let mut viewport = RECT::default();
            let mut current = RECT::default();
            if IsWindowVisible(container).as_bool()
                && GetClientRect(host, &mut viewport).is_ok()
                && GetClientRect(container, &mut current).is_ok()
                && viewport.right > 0
                && viewport.bottom > 0
                && viewport == current
            {
                return LRESULT(1);
            }
        } else if message == WM_SIZE && wparam.0 != SIZE_MINIMIZED as usize {
            let mut viewport = RECT::default();
            let mut current = RECT::default();
            // Wry 先更新控制器边界，再调整容器大小。这里提前调整容器且不同步重绘，
            // 避免新帧被裁成旧尺寸，也避免中途擦除背景造成闪烁。
            if GetClientRect(host, &mut viewport).is_ok()
                && GetClientRect(container, &mut current).is_ok()
                && viewport.right > 0
                && viewport.bottom > 0
                && viewport != current
            {
                let _ = SetWindowPos(
                    container,
                    None,
                    0,
                    0,
                    viewport.right,
                    viewport.bottom,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOREDRAW,
                );
            }
        } else if message == WM_NCDESTROY {
            let _ = RemoveWindowSubclass(host, Some(resize_container_first), subclass_id);
        }
        DefSubclassProc(host, message, wparam, lparam)
    }

    let Ok(host) = window.hwnd() else { return };
    // 编辑器使用独立的窗口类。等待 WebView 提交新尺寸的帧时，保留客户区已绘制的内容。
    // 从父窗口绘制区域中排除子窗口（HWND），避免擦除背景时覆盖 WebView 画面。
    unsafe {
        let style = GetClassLongW(host, GCL_STYLE);
        let redraw_styles = (CS_HREDRAW | CS_VREDRAW).0;
        if style & redraw_styles != 0
            && SetClassLongW(host, GCL_STYLE, (style & !redraw_styles) as i32) == 0
        {
            log::warn!("Could not disable full-window redraws on editor resize");
        }
        let win_style = GetWindowLongW(host, GWL_STYLE) as u32;
        if win_style & WS_CLIPCHILDREN.0 == 0 {
            SetWindowLongW(host, GWL_STYLE, (win_style | WS_CLIPCHILDREN.0) as i32);
        }
    }

    let host = host.0 as usize;
    if let Err(error) = window.with_webview(move |webview| unsafe {
        let host = HWND(host as *mut _);
        let mut container = HWND::default();
        if webview.controller().ParentWindow(&mut container).is_ok()
            && GetParent(container).is_ok_and(|parent| parent == host)
        {
            let container_cls = GetClassLongW(container, GCL_STYLE);
            let redraw_styles = (CS_HREDRAW | CS_VREDRAW).0;
            if container_cls & redraw_styles != 0 {
                SetClassLongW(
                    container,
                    GCL_STYLE,
                    (container_cls & !redraw_styles) as i32,
                );
            }
            // 保留 Wry 默认的同级窗口绘制方式。Tauri 在 WebView 上方放置了一个
            // 只接收大小调整输入的 HWND，启用 WS_CLIPSIBLINGS 会让 WebView
            // 无法重绘该窗口背后仍然可见的区域。
            if !SetWindowSubclass(host, Some(resize_container_first), 1, container.0 as usize)
                .as_bool()
            {
                log::warn!("Could not install the editor WebView resize handler");
            }
        }
    }) {
        log::warn!("Could not access the editor WebView: {error}");
    }
}

/// 关闭编辑器内不需要的浏览器界面。
#[cfg(windows)]
fn disable_browser_ui(controller: ICoreWebView2Controller) -> Result<()> {
    // Tauri 在控件所属的 UI 线程上调用此函数。禁用浏览器快捷键后，
    // 应用仍可收到编辑和剪贴板操作的输入。
    unsafe {
        let bridge = HSTRING::from(include_str!("../../src/utils/previewFrameBridge.js"));
        controller
            .CoreWebView2()?
            .AddScriptToExecuteOnDocumentCreated(
                &bridge,
                &webview2_com::AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(
                    Box::new(|result, _| result),
                ),
            )?;
        let settings = controller.CoreWebView2()?.Settings()?;
        settings.SetAreDefaultContextMenusEnabled(false)?;
        settings.SetAreDefaultScriptDialogsEnabled(false)?;
        settings.SetAreDevToolsEnabled(cfg!(debug_assertions))?;
        settings.SetIsStatusBarEnabled(false)?;
        settings.SetIsZoomControlEnabled(false)?;
        if let Ok(shortcuts) = settings.cast::<ICoreWebView2Settings3>() {
            shortcuts.SetAreBrowserAcceleratorKeysEnabled(cfg!(debug_assertions))?;
        }
        if let Ok(autofill) = settings.cast::<ICoreWebView2Settings4>() {
            autofill.SetIsGeneralAutofillEnabled(false)?;
            autofill.SetIsPasswordAutosaveEnabled(false)?;
        }
        if let Ok(zoom) = settings.cast::<ICoreWebView2Settings5>() {
            zoom.SetIsPinchZoomEnabled(false)?;
        }
        if let Ok(navigation) = settings.cast::<ICoreWebView2Settings6>() {
            navigation.SetIsSwipeNavigationEnabled(false)?;
        }
    }
    Ok(())
}

/// 创建统一禁用浏览器默认右键菜单的 Tauri 插件。Windows 上还会注册预览通信脚本并配置 WebView2 控件。
/// 个别控件配置失败只记录警告，避免阻塞窗口初始化。
pub fn plugin() -> plugin::TauriPlugin<Wry> {
    let builder = plugin::Builder::new("moki-webview-defaults").js_init_script(
        "document.addEventListener('contextmenu', (event) => event.preventDefault());",
    );
    #[cfg(windows)]
    let builder = builder.on_webview_ready(|webview| {
        if let Err(error) = webview.with_webview(|platform| {
            if let Err(error) = disable_browser_ui(platform.controller()) {
                log::warn!("Could not disable default WebView controls: {error}");
            }
        }) {
            log::warn!("Could not access WebView controls: {error}");
        }
    });
    builder.build()
}
