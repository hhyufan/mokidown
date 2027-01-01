use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use crate::startup_gate::StartupGate;

/// 由应用管理的启动状态，串行协调启动画面和主窗口对显示时机的请求。
pub struct StartupState(Mutex<StartupGate>);

impl StartupState {
    /// 创建启动状态。通过文件关联启动时跳过动画，仍需等待工作区就绪。
    pub fn new(associated_file_launch: bool) -> Self {
        Self(Mutex::new(StartupGate {
            animation_suppressed: associated_file_launch,
            ..StartupGate::default()
        }))
    }
}

/// 记录启动失败原因，在 Windows 发布版中用系统消息框提示用户。
#[cfg(all(windows, not(debug_assertions)))]
pub fn show_startup_error(error: &tauri::Error) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

    log::error!("[startup] {error}");
    let title: Vec<_> = "MokiDown".encode_utf16().chain([0]).collect();
    let message: Vec<_> = format!("MokiDown could not start.\n\n{error}")
        .encode_utf16()
        .chain([0])
        .collect();
    unsafe { MessageBoxW(0, message.as_ptr(), title.as_ptr(), MB_OK | MB_ICONERROR) };
}

/// 更新器装完后拉起应用时带的参数。React 安装器用这个值告诉主程序
/// 「这次是被更新拉起来的」。
pub const AFTER_UPDATE_FLAG: &str = "--moki-after-update";

/// 本次启动是不是「刚更新完」。是的话不播原生启动动画（用户刚在安装器里
/// 看过一遍流程，再放一遍开屏是重复的），改由主窗口播工作区入场动画。
pub fn is_after_update_launch() -> bool {
    std::env::args().any(|arg| arg == AFTER_UPDATE_FLAG)
}

/// 检查工作区是否尚未完成启动交接。未注册启动状态时返回假。
pub fn is_starting(app: &AppHandle) -> bool {
    app.try_state::<StartupState>()
        .is_some_and(|state| !state.0.lock().unwrap().finished)
}

/// 从启动页交接到工作区。
#[cfg(not(target_os = "android"))]
fn hand_over(app: &AppHandle) -> Result<(), String> {
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    main.show().map_err(|error| error.to_string())?;
    main.unminimize().map_err(|error| error.to_string())?;
    // 交接焦点前先移除置顶的启动画面。仅显示窗口无法还原最小化状态或激活窗口。
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.set_always_on_top(false);
        if let Err(error) = splash.close() {
            log::warn!("[startup] Could not close splash: {error}");
        }
    }
    main.set_focus().map_err(|error| error.to_string())?;
    let mut gate = app.state::<StartupState>().inner().0.lock().unwrap();
    let animate_workspace = !gate.animation_suppressed && is_after_update_launch();
    gate.finished = true;
    drop(gate);
    if animate_workspace {
        let _ = main.emit("moki:workspace-enter", ());
    }
    Ok(())
}

/// 在 macOS 上禁用本次启动动画，并尝试关闭已经创建的启动窗口。
#[cfg(target_os = "macos")]
pub fn suppress_startup_animation(app: &AppHandle) {
    app.state::<StartupState>()
        .0
        .lock()
        .unwrap()
        .animation_suppressed = true;
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.close();
    }
}

/// 仅允许主窗口请求创建桌面启动画面。更新后启动、动画已禁用或工作区已接管时跳过。
/// 主线程调度失败会返回错误，建窗失败只记日志。
#[tauri::command]
pub async fn request_startup_splash(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the main window can request a startup animation".into());
    }
    #[cfg(desktop)]
    {
        let handle = app.clone();
        app.run_on_main_thread(move || {
            if is_after_update_launch()
                || !handle
                    .state::<StartupState>()
                    .0
                    .lock()
                    .unwrap()
                    .can_show_splash()
                || handle.get_webview_window("splash").is_some()
            {
                return;
            }
            let Some(config) = handle
                .config()
                .app
                .windows
                .iter()
                .find(|config| config.label == "splash")
            else {
                return;
            };
            let result = tauri::WebviewWindowBuilder::from_config(&handle, config)
                .and_then(|builder| crate::webview_defaults::app_window(builder).build());
            if let Err(error) = result {
                log::warn!("[startup] Could not create splash window: {error}");
            }
        })
        .map_err(|error| error.to_string())?;
    }
    #[cfg(not(desktop))]
    let _ = app;
    Ok(())
}

/// 请求一次主界面交接。
#[cfg(not(target_os = "android"))]
fn request_handover(app: AppHandle) {
    let scheduled = app.state::<StartupState>().0.lock().unwrap().schedule();
    if !scheduled {
        return;
    }
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if let Err(error) = hand_over(&handle) {
            handle.state::<StartupState>().0.lock().unwrap().scheduled = false;
            log::error!("[startup] Window handover failed: {error}");
        }
    }) {
        app.state::<StartupState>().0.lock().unwrap().scheduled = false;
        log::error!("[startup] Could not schedule window handover: {error}");
    }
}

// 大文档加载较慢时保留启动画面，避免显示尚未绘制的工作区。
/// 在桌面端启动一次延迟检查。10 秒后工作区仍未就绪则记录警告，继续等待首帧。
pub fn install_watchdog(app: &AppHandle) {
    #[cfg(not(target_os = "android"))]
    {
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(10));
            if is_starting(&handle) {
                log::warn!(
                    "[startup] Workspace is still preparing its first frame after 10 seconds"
                );
            }
        });
    }
    #[cfg(target_os = "android")]
    let _ = app;
}

/// 同时设置宿主与 WebView 的底色，与 index.html 在工作区绘制前使用的配色一致。
#[cfg(not(target_os = "android"))]
fn set_window_background(window: &tauri::WebviewWindow, dark: bool) -> Result<(), String> {
    let (r, g, b) = if dark { (18, 18, 18) } else { (245, 245, 247) };
    window
        .set_background_color(Some(tauri::window::Color(r, g, b, 255)))
        .map_err(|error| error.to_string())
}

/// 切换主题时同步主窗口底色，避免最大化等待 WebView2 新帧时露出启动时的旧颜色。
#[cfg(windows)]
#[tauri::command]
pub fn sync_editor_background(window: tauri::WebviewWindow, dark: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the main window can update the editor background".into());
    }
    set_window_background(&window, dark)
}

/// 由启动窗口报告首帧就绪。若仍允许显示启动画面，则先按主题设置背景，再显示窗口。
/// 其他窗口调用或设置窗口失败时返回错误。
#[tauri::command]
pub fn splash_ready(
    app: AppHandle,
    window: tauri::WebviewWindow,
    dark: bool,
) -> Result<(), String> {
    if window.label() != "splash" {
        return Err("Only the splash window can announce its first frame".into());
    }
    #[cfg(not(target_os = "android"))]
    {
        if !app
            .state::<StartupState>()
            .0
            .lock()
            .unwrap()
            .can_show_splash()
        {
            return Ok(());
        }
        set_window_background(&window, dark)?;
        window.show().map_err(|error| error.to_string())?;
    }
    #[cfg(target_os = "android")]
    let _ = (app, dark);
    Ok(())
}

/// 仅允许主窗口报告工作区就绪。桌面端按可选主题设置背景，随后调度显示主窗口和关闭启动画面。
/// 重复通知不会重复交接，异步交接失败后可再次请求。
#[tauri::command]
pub fn main_window_ready(
    app: AppHandle,
    window: tauri::WebviewWindow,
    dark: Option<bool>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the main window can announce readiness".into());
    }
    #[cfg(not(target_os = "android"))]
    {
        // 刷新页面或从阅读器重建主窗口时，启动交接已结束，新的底色仍需生效。
        if let Some(dark) = dark {
            set_window_background(&window, dark)?;
        }
        request_handover(app);
    }
    #[cfg(target_os = "android")]
    let _ = (app, dark);
    Ok(())
}

/// 告诉前端本次是不是「刚更新完」，由前端决定要不要播工作区入场动画。
#[tauri::command]
pub fn startup_after_update() -> bool {
    is_after_update_launch()
}
