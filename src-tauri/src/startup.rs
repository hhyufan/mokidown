use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use crate::startup_gate::StartupGate;

pub struct StartupState(Mutex<StartupGate>);

impl StartupState {
    pub fn new(associated_file_launch: bool) -> Self {
        Self(Mutex::new(StartupGate {
            animation_suppressed: associated_file_launch,
            ..StartupGate::default()
        }))
    }
}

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

pub fn is_starting(app: &AppHandle) -> bool {
    app.try_state::<StartupState>()
        .is_some_and(|state| !state.0.lock().unwrap().finished)
}

#[cfg(not(target_os = "android"))]
fn hand_over(app: &AppHandle) -> Result<(), String> {
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    main.show().map_err(|error| error.to_string())?;
    main.unminimize().map_err(|error| error.to_string())?;
    // Remove the always-on-top splash before transferring focus. Showing a
    // hidden window alone does not restore a minimized window or activate it.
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

// Slow documents retain the splash until the workspace can hand over.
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
        let background = if dark { (18, 18, 18) } else { (245, 245, 247) };
        window
            .set_background_color(Some(tauri::window::Color(
                background.0,
                background.1,
                background.2,
                255,
            )))
            .map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
    }
    #[cfg(target_os = "android")]
    let _ = (app, dark);
    Ok(())
}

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
        if app.state::<StartupState>().0.lock().unwrap().scheduled {
            return Ok(());
        }
        if let Some(dark) = dark {
            let (r, g, b) = if dark { (18, 18, 18) } else { (245, 245, 247) };
            window
                .set_background_color(Some(tauri::window::Color(r, g, b, 255)))
                .map_err(|error| error.to_string())?;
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
