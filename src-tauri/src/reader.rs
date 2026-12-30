use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
#[cfg(windows)]
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow};

// Android 上 WebviewWindow 没有桌面窗口 API（close/show/set_focus…）。
// reader 的窗口逻辑在移动端不会运行，这里提供同名的 no-op 扩展方法，
// 让整个模块能跨平台编译；窗口相关函数在 Android 下不会被调用。
#[cfg(target_os = "android")]
mod android_window_shim {
    use tauri::{Manager, Runtime, WebviewWindow, WebviewWindowBuilder};

    /// 为 Android 编译提供的桌面窗口操作占位接口，不在移动端执行独立阅读器窗口逻辑。
    pub trait DesktopWindow {
        /// 移动端忽略桌面关闭请求。
        fn close(&self) -> Result<(), tauri::Error> {
            Ok(())
        }
        /// 移动端跳过独立窗口显示。
        fn show(&self) -> Result<(), tauri::Error> {
            Ok(())
        }
        /// 移动端跳过独立窗口隐藏。
        fn hide(&self) -> Result<(), tauri::Error> {
            Ok(())
        }
        /// 移动端无需切换桌面焦点。
        fn set_focus(&self) -> Result<(), tauri::Error> {
            Ok(())
        }
        /// 移动端忽略恢复最小化请求。
        fn unminimize(&self) -> Result<(), tauri::Error> {
            Ok(())
        }
        /// 移动端忽略任务栏设置。
        fn set_skip_taskbar(&self, _skip: bool) -> Result<(), tauri::Error> {
            Ok(())
        }
        /// 移动端跳过窗口最小尺寸设置。
        fn set_min_size<S>(&self, _size: Option<S>) -> Result<(), tauri::Error> {
            Ok(())
        }
        /// 移动端跳过桌面定位。
        fn set_position<P: Into<tauri::Position>>(&self, _position: P) -> Result<(), tauri::Error> {
            Ok(())
        }
    }

    impl<R: Runtime> DesktopWindow for WebviewWindow<R> {}

    /// 为 Android 上的构建器补齐桌面窗口配置方法，忽略仅适用于桌面的参数。
    pub trait DialogTitle {
        /// 接收桌面窗口标题选项。
        fn title<T: Into<String>>(self, _title: T) -> Self;
        /// 接收窗口内容尺寸选项。
        fn inner_size(self, _width: f64, _height: f64) -> Self;
        /// 接收最小窗口尺寸选项。
        fn min_inner_size(self, _width: f64, _height: f64) -> Self;
        /// 接收系统边框选项。
        fn decorations(self, _value: bool) -> Self;
        /// 接收窗口阴影选项。
        fn shadow(self, _value: bool) -> Self;
        /// 接收初始焦点选项。
        fn focused(self, _value: bool) -> Self;
        /// 接收任务栏可见性选项。
        fn skip_taskbar(self, _value: bool) -> Self;
        /// 接收窗口初始显示选项。
        fn visible(self, _value: bool) -> Self;
        /// 接收桌面窗口位置选项。
        fn position(self, _x: f64, _y: f64) -> Self;
    }

    impl<'a, R: Runtime, M: Manager<R>> DialogTitle for WebviewWindowBuilder<'a, R, M> {
        /// 忽略标题并返回移动端构建器。
        fn title<T: Into<String>>(self, _title: T) -> Self {
            self
        }
        /// 忽略桌面内容区尺寸。
        fn inner_size(self, _width: f64, _height: f64) -> Self {
            self
        }
        /// 忽略桌面最小窗口尺寸。
        fn min_inner_size(self, _width: f64, _height: f64) -> Self {
            self
        }
        /// 保留系统默认边框行为。
        fn decorations(self, _value: bool) -> Self {
            self
        }
        /// 忽略桌面投影配置。
        fn shadow(self, _value: bool) -> Self {
            self
        }
        /// 保留系统焦点管理。
        fn focused(self, _value: bool) -> Self {
            self
        }
        /// 跳过桌面任务栏配置。
        fn skip_taskbar(self, _value: bool) -> Self {
            self
        }
        /// 保留移动端默认可见性。
        fn visible(self, _value: bool) -> Self {
            self
        }
        /// 忽略桌面窗口坐标。
        fn position(self, _x: f64, _y: f64) -> Self {
            self
        }
    }
}

#[cfg(target_os = "android")]
use android_window_shim::{DesktopWindow, DialogTitle};

/// 编辑器和阅读器之间交接的文档，可携带未保存正文、编码、换行符和窗口打开信息。
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderDocument {
    pub id: String,
    pub name: String,
    pub path: String,
    pub content: Option<String>,
    #[serde(default)]
    pub modified: bool,
    #[serde(default)]
    pub keep_source: bool,
    pub encoding: Option<String>,
    pub line_ending: Option<String>,
    #[serde(default)]
    pub opening: Option<ReaderOpening>,
    #[serde(default)]
    pub prerender: bool,
}

/// 从拖动预览展开阅读窗口时的初始坐标和预览外观。
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderOpening {
    pub x: f64,
    pub y: f64,
    pub preview: DragPreview,
}

/// 标签脱离窗口后提交的文档与落点，用于决定新阅读窗口的位置。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderDetachDrop {
    pub document: ReaderDocument,
    pub x: f64,
    pub y: f64,
}

/// 标签拖动期间的预览内容、尺寸和指针偏移，令牌用于对应预先准备的阅读器。
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DragPreview {
    pub name: String,
    pub icon: String,
    pub background: String,
    pub color: String,
    pub border: String,
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub width: f64,
    #[serde(default)]
    pub height: f64,
    #[serde(default)]
    pub offset_x: f64,
    #[serde(default)]
    pub offset_y: f64,
    #[serde(default)]
    pub appearance: HashMap<String, String>,
    #[serde(default)]
    pub markup: String,
}

/// 按窗口管理阅读文档、交接队列、拖动监听和空闲窗口的共享状态。
#[derive(Default)]
pub struct ReaderState {
    documents: Mutex<HashMap<String, ReaderDocument>>,
    handover: Mutex<Vec<ReaderDocument>>,
    main_is_reader: Mutex<bool>,
    detach_watchers: Mutex<HashMap<String, Arc<AtomicBool>>>,
    previews: Mutex<HashMap<String, (DragPreview, Arc<AtomicBool>)>>,
    prepared_readers: Mutex<HashMap<String, String>>,
    idle_reader: Mutex<Option<String>>,
    idle_building: AtomicBool,
}

static NEXT_WINDOW: AtomicU64 = AtomicU64::new(1);

#[cfg(any(windows, test))]
struct ReaderBuildPermit<'a>(&'a AtomicBool);

#[cfg(any(windows, test))]
impl<'a> ReaderBuildPermit<'a> {
    /// 原子占用窗口创建名额。
    fn acquire(flag: &'a AtomicBool) -> Option<Self> {
        flag.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| Self(flag))
    }
}

#[cfg(any(windows, test))]
impl Drop for ReaderBuildPermit<'_> {
    /// 释放窗口创建标记以允许重试。
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

/// 确定阅读器偏好的存储位置。
fn preference_path(_app: &AppHandle) -> Result<std::path::PathBuf, String> {
    #[cfg(all(windows, debug_assertions))]
    let directory = crate::webview_defaults::development_profile("editor");
    #[cfg(not(all(windows, debug_assertions)))]
    let directory = _app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(directory.join("associated-open-mode.json"))
}

/// 读取关联文件的打开偏好。仅显式选择阅读器时返回真，配置缺失、损坏或不可读时使用编辑器。
pub fn associated_reader_mode(app: &AppHandle) -> bool {
    preference_path(app)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .is_some_and(|value| value == "\"reader\"")
}

/// 保存关联文件的打开方式。仅接受 reader 或 editor，值未变化时跳过写盘。
#[tauri::command]
pub fn set_associated_open_mode(app: AppHandle, mode: String) -> Result<(), String> {
    let value = match mode.as_str() {
        "reader" => "\"reader\"",
        "editor" => "\"editor\"",
        _ => return Err("Invalid associated open mode".into()),
    };
    let path = preference_path(&app)?;
    if std::fs::read_to_string(&path).ok().as_deref() == Some(value) {
        return Ok(());
    }
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(path, value).map_err(|e| e.to_string())
}

/// 用原路径作为文档标识，从末级路径提取显示名。此处只构造描述信息，文件内容留待阅读器加载。
pub fn from_path(path: String) -> ReaderDocument {
    ReaderDocument {
        id: path.clone(),
        name: std::path::Path::new(&path)
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        path,
        ..Default::default()
    }
}

/// 恢复调用窗口绑定的文档。主窗口会尝试同步打开偏好，首次按阅读模式启动时接收首个文件，
/// 并为其余文件分别建窗。无需进入阅读模式或没有关联文档时返回 None。
#[tauri::command]
pub async fn reader_bootstrap(
    app: AppHandle,
    window: WebviewWindow,
    mode: String,
    editor: bool,
) -> Result<Option<ReaderDocument>, String> {
    if window.label() != "main" {
        return Ok(app
            .state::<ReaderState>()
            .documents
            .lock()
            .unwrap()
            .get(window.label())
            .cloned());
    }
    let open_reader = mode == "reader";
    if let Err(error) = set_associated_open_mode(app.clone(), mode) {
        log::warn!("Could not save the file association preference at startup: {error}");
    }
    if editor || !open_reader {
        return Ok(None);
    }
    // 页面重新加载后，主阅读窗口仍打开原先绑定的文档。
    if let Some(document) = app
        .state::<ReaderState>()
        .documents
        .lock()
        .unwrap()
        .get("main")
        .cloned()
    {
        return Ok(Some(document));
    }
    let paths = crate::launch_markdown_paths();
    let mut paths = paths.into_iter();
    let Some(first) = paths.next() else {
        return Ok(None);
    };
    let document = from_path(first);
    app.state::<ReaderState>()
        .documents
        .lock()
        .unwrap()
        .insert("main".into(), document.clone());
    *app.state::<ReaderState>().main_is_reader.lock().unwrap() = true;
    for path in paths {
        create_reader(&app, from_path(path), None, None)?;
    }
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.close();
    }
    Ok(Some(document))
}

/// 登记文档并创建隐藏的阅读窗口，返回窗口标签。拖拽展开位置优先于可选的屏幕坐标。
/// 内嵌正文超过文本上限时拒绝创建，建窗失败则撤销登记。
pub fn create_reader(
    app: &AppHandle,
    document: ReaderDocument,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<String, String> {
    if document
        .content
        .as_ref()
        .is_some_and(|text| text.len() > crate::text_file::MAX_TEXT_BYTES as usize)
    {
        return Err("Document exceeds the text size limit".into());
    }
    let label = format!("reader-{}", NEXT_WINDOW.fetch_add(1, Ordering::Relaxed));
    app.state::<ReaderState>()
        .documents
        .lock()
        .unwrap()
        .insert(label.clone(), document.clone());
    let result = (|| {
        let mut builder = tauri::WebviewWindowBuilder::new(
            app,
            &label,
            WebviewUrl::App("index.html?reader=1".into()),
        )
        .title(format!("{} - MokiDown", document.name))
        .inner_size(900.0, 720.0)
        .decorations(false)
        .shadow(false)
        .focused(false)
        .skip_taskbar(document.prerender)
        .visible(false);
        if let Some(opening) = &document.opening {
            // 仅在 macOS 以外的桌面平台启用透明拖拽预览。
            // macOS 上的阅读器只使用公开的窗口 API。
            #[cfg(all(desktop, not(target_os = "macos")))]
            {
                builder = builder.transparent(true);
            }
            builder = builder
                .inner_size(
                    if document.prerender {
                        900.0
                    } else {
                        opening.preview.width.max(32.0)
                    },
                    if document.prerender {
                        720.0
                    } else {
                        opening.preview.height.max(20.0)
                    },
                )
                .min_inner_size(1.0, 1.0)
                .position(opening.x, opening.y);
        } else if let (Some(x), Some(y)) = (x, y) {
            if x.is_finite() && y.is_finite() {
                builder = builder.position(x - 100.0, y - 20.0);
            }
        }
        if document.opening.is_none() {
            builder = builder.min_inner_size(360.0, 240.0);
        }
        let window = crate::webview_defaults::app_window(builder)
            .build()
            .map_err(|e| e.to_string())?;
        #[cfg(windows)]
        {
            crate::window_frame::configure(&window, document.opening.is_none());
            crate::webview_defaults::prepare_editor_resize(&window);
        }
        Ok::<_, String>(label.clone())
    })();
    if result.is_err() {
        app.state::<ReaderState>()
            .documents
            .lock()
            .unwrap()
            .remove(&label);
    }
    result
}

/// 按拖拽令牌优先激活已预渲染的窗口，否则尝试复用空闲阅读器或新建窗口。返回接收文档的窗口标签。
#[tauri::command]
pub async fn open_reader_window(
    app: AppHandle,
    document: ReaderDocument,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<String, String> {
    if let Some(opening) = &document.opening {
        let prepared = app
            .state::<ReaderState>()
            .prepared_readers
            .lock()
            .unwrap()
            .remove(&opening.preview.token);
        if let Some(label) = prepared {
            if let Some(window) = app.get_webview_window(&label) {
                app.state::<ReaderState>()
                    .documents
                    .lock()
                    .unwrap()
                    .insert(label.clone(), document);
                window
                    .set_skip_taskbar(false)
                    .map_err(|error| error.to_string())?;
                window
                    .emit("reader:activate", ())
                    .map_err(|error| error.to_string())?;
                return Ok(label);
            }
        }
    }
    acquire_reader(&app, document, x, y)
}

/// 丢弃已预热的阅读窗口。
fn discard_prepared_reader(app: &AppHandle, token: &str) {
    let label = app
        .state::<ReaderState>()
        .prepared_readers
        .lock()
        .unwrap()
        .remove(token);
    if let Some(label) = label {
        if let Some(window) = app.get_webview_window(&label) {
            let state = app.state::<ReaderState>();
            let mut idle = state.idle_reader.lock().unwrap();
            if idle.is_none() {
                *idle = Some(label.clone());
                drop(idle);
                let document = idle_document(0.0, 0.0);
                app.state::<ReaderState>()
                    .documents
                    .lock()
                    .unwrap()
                    .insert(label, document.clone());
                if window.emit("reader:prepare", document).is_err() {
                    let _ = window.close();
                }
            } else {
                drop(idle);
                let _ = window.close();
            }
        }
    }
}

/// 创建待命窗口使用的空文档。
fn idle_document(x: f64, y: f64) -> ReaderDocument {
    ReaderDocument {
        id: "reader-idle".into(),
        name: "Untitled.md".into(),
        content: Some(String::new()),
        prerender: true,
        opening: Some(ReaderOpening {
            x,
            y,
            preview: DragPreview {
                width: 180.0,
                height: 36.0,
                ..Default::default()
            },
        }),
        ..Default::default()
    }
}

/// 确保有可复用的待命阅读器。
#[cfg(windows)]
fn ensure_idle_reader(app: &AppHandle, source: &WebviewWindow) -> Result<(), String> {
    let state = app.state::<ReaderState>();
    let Some(_permit) = ReaderBuildPermit::acquire(&state.idle_building) else {
        return Ok(());
    };
    let idle_snapshot = state.idle_reader.lock().unwrap().clone();
    if idle_snapshot
        .as_ref()
        .is_some_and(|label| app.get_webview_window(label).is_some())
    {
        return Ok(());
    }
    let origin = source.outer_position().map_err(|error| error.to_string())?;
    let scale = source.scale_factor().map_err(|error| error.to_string())?;
    let label = create_reader(
        app,
        idle_document(f64::from(origin.x) / scale, f64::from(origin.y) / scale),
        None,
        None,
    )?;
    // 创建 WebView 可能需要等待 UI 线程，因此创建完成后才能获取状态锁。
    let retained = {
        let mut idle = state.idle_reader.lock().unwrap();
        if idle.is_none() || *idle == idle_snapshot {
            *idle = Some(label.clone());
            true
        } else {
            false
        }
    };
    if !retained {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.close();
        }
    }
    Ok(())
}

/// 为阅读请求取得可用窗口。
fn acquire_reader(
    app: &AppHandle,
    document: ReaderDocument,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<String, String> {
    if document
        .content
        .as_ref()
        .is_some_and(|text| text.len() > crate::text_file::MAX_TEXT_BYTES as usize)
    {
        return Err("Document exceeds the text size limit".into());
    }
    let idle = app
        .state::<ReaderState>()
        .idle_reader
        .lock()
        .unwrap()
        .take();
    if let Some(label) = idle {
        if let Some(window) = app.get_webview_window(&label) {
            // 先配置好隐藏的宿主窗口，再发布新会话。
            let configured = (|| {
                window
                    .set_skip_taskbar(document.prerender)
                    .map_err(|error| error.to_string())?;
                window
                    .set_min_size(Some(tauri::LogicalSize::new(
                        if document.opening.is_some() {
                            1.0
                        } else {
                            360.0
                        },
                        if document.opening.is_some() {
                            1.0
                        } else {
                            240.0
                        },
                    )))
                    .map_err(|error| error.to_string())?;
                if let Some(opening) = &document.opening {
                    window
                        .set_position(tauri::LogicalPosition::new(opening.x, opening.y))
                        .map_err(|error| error.to_string())?;
                } else if let (Some(x), Some(y)) = (x, y) {
                    if x.is_finite() && y.is_finite() {
                        window
                            .set_position(tauri::LogicalPosition::new(x - 100.0, y - 20.0))
                            .map_err(|error| error.to_string())?;
                    }
                }
                Ok::<_, String>(())
            })();
            if configured.is_err() {
                let _ = window.close();
                return create_reader(app, document, x, y);
            }
            app.state::<ReaderState>()
                .documents
                .lock()
                .unwrap()
                .insert(label.clone(), document.clone());
            if window.emit("reader:prepare", &document).is_ok() {
                return Ok(label);
            }
            let _ = window.close();
        }
    }
    create_reader(app, document, x, y)
}

/// 取得调用窗口绑定的文档快照，没有登记时返回 None。
#[tauri::command]
pub fn reader_current_document(app: AppHandle, window: WebviewWindow) -> Option<ReaderDocument> {
    app.state::<ReaderState>()
        .documents
        .lock()
        .unwrap()
        .get(window.label())
        .cloned()
}

/// 替换当前阅读器的内存文档，同时清除拖拽展开和预渲染状态。未登记的窗口或超限正文会被拒绝。
#[tauri::command]
pub fn reader_replace_document(
    app: AppHandle,
    window: WebviewWindow,
    mut document: ReaderDocument,
) -> Result<(), String> {
    if document
        .content
        .as_ref()
        .is_some_and(|text| text.len() > crate::text_file::MAX_TEXT_BYTES as usize)
    {
        return Err("Document exceeds the text size limit".into());
    }
    document.opening = None;
    document.prerender = false;
    let state = app.state::<ReaderState>();
    let mut documents = state.documents.lock().unwrap();
    let current = documents
        .get_mut(window.label())
        .ok_or_else(|| "Only a reader can replace its current document".to_string())?;
    *current = document;
    Ok(())
}

/// 为 Windows 主窗口预先准备隐藏的拖拽预览和空闲阅读器。其他窗口或平台调用时直接返回。
#[tauri::command]
pub async fn prepare_drag_preview(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Ok(());
    }
    #[cfg(windows)]
    {
        ensure_drag_preview(&app, &window)?;
        ensure_idle_reader(&app, &window)?;
    }
    #[cfg(not(windows))]
    let _ = app;
    Ok(())
}

/// 准备拖动过程中的预览窗口。
#[cfg(windows)]
fn ensure_drag_preview(app: &AppHandle, source: &WebviewWindow) -> Result<WebviewWindow, String> {
    if let Some(preview) = app.get_webview_window("drag-preview") {
        return Ok(preview);
    }
    let origin = source.outer_position().map_err(|error| error.to_string())?;
    let scale = source.scale_factor().map_err(|error| error.to_string())?;
    let builder = tauri::WebviewWindowBuilder::new(
        app,
        "drag-preview",
        WebviewUrl::App("drag-preview.html".into()),
    )
    .title("MokiDown drag preview")
    .inner_size(308.0, 84.0)
    .position(f64::from(origin.x) / scale, f64::from(origin.y) / scale)
    .decorations(false)
    .shadow(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .focusable(false)
    .visible(false);
    let preview = crate::webview_defaults::app_window(builder)
        .build()
        .map_err(|error| error.to_string())?;
    if let Err(error) = preview.set_ignore_cursor_events(true) {
        let _ = preview.close();
        return Err(error.to_string());
    }
    Ok(preview)
}

/// 在 Windows 主窗口启动标签拖出监视，取消同窗口的上一次监视。可选用系统文件拖放。
/// 成功表示监视已启动，实际拖出结果稍后通知前端。其他平台和子窗口跳过监视。
#[tauri::command]
pub async fn begin_reader_tab_detach_watch(
    app: AppHandle,
    window: WebviewWindow,
    document: ReaderDocument,
    preview: Option<DragPreview>,
    shell_drop: Option<bool>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Ok(());
    }

    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            GetAsyncKeyState, VK_ESCAPE, VK_LBUTTON,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetCursorPos, SetWindowPos, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER,
        };

        // 无边框窗口用于调整大小的隐形边缘不属于 WebView 的拖拽区域。
        // 与编辑器保持一致，按客户区边界判断是否拖出。
        let origin = window.inner_position().map_err(|error| error.to_string())?;
        let size = window.inner_size().map_err(|error| error.to_string())?;
        let scale = window.scale_factor().map_err(|error| error.to_string())?;
        let shell_handle = if shell_drop.unwrap_or_default() {
            Some(window.hwnd().map_err(|error| error.to_string())?.0 as isize)
        } else {
            None
        };
        let label = window.label().to_string();
        let cancelled = Arc::new(AtomicBool::new(false));
        let preview_label = "drag-preview".to_string();
        let ready = Arc::new(AtomicBool::new(false));
        let token = preview
            .as_ref()
            .map(|preview| preview.token.clone())
            .unwrap_or_default();
        let offset_x = preview.as_ref().map_or(0.0, |preview| preview.offset_x) * scale;
        let offset_y = preview.as_ref().map_or(0.0, |preview| preview.offset_y) * scale;
        let warm_preview = if shell_handle.is_none() {
            preview.clone()
        } else {
            None
        };
        let warm_document = document.clone();
        if let Some(previous) = app
            .state::<ReaderState>()
            .detach_watchers
            .lock()
            .unwrap()
            .get(&label)
        {
            previous.store(true, Ordering::Release);
        }
        let create_preview = |preview: DragPreview| -> Result<WebviewWindow, String> {
            let width = if preview.width > 0.0 {
                preview.width.clamp(32.0, 1200.0)
            } else {
                260.0
            };
            let height = if preview.height > 0.0 {
                preview.height.clamp(20.0, 200.0)
            } else {
                36.0
            };
            let preview_window = ensure_drag_preview(&app, &window)?;
            preview_window.hide().map_err(|error| error.to_string())?;
            preview_window
                .set_size(tauri::PhysicalSize::new(
                    ((width + 48.0) * scale).round() as u32,
                    ((height + 48.0) * scale).round() as u32,
                ))
                .map_err(|error| error.to_string())?;
            app.state::<ReaderState>()
                .previews
                .lock()
                .unwrap()
                .insert(preview_label.clone(), (preview.clone(), Arc::clone(&ready)));
            preview_window
                .emit("reader:preview-update", preview)
                .map_err(|error| error.to_string())?;
            Ok(preview_window)
        };
        let preview_window = preview.and_then(|preview| match create_preview(preview) {
            Ok(window) => Some(window),
            Err(error) => {
                close_preview_for_token(&app, &token);
                log::warn!("[reader] Could not prepare drag preview: {error}");
                let _ = app.emit_to("main", "reader:native-preview-failed", &token);
                None
            }
        });
        if let Some(previous) = app
            .state::<ReaderState>()
            .detach_watchers
            .lock()
            .unwrap()
            .insert(label.clone(), Arc::clone(&cancelled))
        {
            previous.store(true, Ordering::Release);
        }

        let monitor_app = app.clone();
        let preview_hwnd = preview_window
            .as_ref()
            .and_then(|window| window.hwnd().ok())
            .map(|hwnd| hwnd.0 as isize);
        let monitor_flag = Arc::clone(&cancelled);
        let cleanup_label = label.clone();
        let failed_preview_label = preview_label.clone();
        let spawn = std::thread::Builder::new()
            .name("reader-tab-detach".into())
            .spawn(move || {
                let mut document = document;
                let started = Instant::now();
                let mut visible = false;
                let mut preview_failed = false;
                let mut previous_position = None;
                let mut handover = false;
                let mut shell_started = false;
                let mut released_inside = false;
                loop {
                    // 系统原生拖拽开始后，资源管理器（Explorer）会接管指针捕获。
                    if (monitor_flag.load(Ordering::Acquire) && !shell_started)
                        || started.elapsed() > Duration::from_secs(120)
                        || unsafe { GetAsyncKeyState(i32::from(VK_ESCAPE)) } < 0
                        || monitor_app.get_webview_window("main").is_none()
                    {
                        break;
                    }
                    let mut cursor = POINT { x: 0, y: 0 };
                    // SAFETY: 传给 GetCursorPos 的指针指向可写的 POINT 变量。
                    let cursor_valid = unsafe { GetCursorPos(&mut cursor) } != 0;
                    if !cursor_valid {
                        break;
                    }
                    // SAFETY: 此处 GetAsyncKeyState 仅读取当前鼠标左键状态。
                    let button_down = unsafe { GetAsyncKeyState(i32::from(VK_LBUTTON)) } < 0;
                    let left = i64::from(origin.x);
                    let top = i64::from(origin.y);
                    let right = left + i64::from(size.width);
                    let bottom = top + i64::from(size.height);
                    let outside = i64::from(cursor.x) < left
                        || i64::from(cursor.x) >= right
                        || i64::from(cursor.y) < top
                        || i64::from(cursor.y) >= bottom;
                    let has_current_preview = preview_window.is_some() && {
                        let state = monitor_app.state::<ReaderState>();
                        let previews = state.previews.lock().unwrap();
                        previews.get(&preview_label).is_some_and(|(_, flag)| Arc::ptr_eq(flag, &ready))
                    };
                    if let Some(preview_window) = preview_window.as_ref().filter(|_| has_current_preview) {
                        // 在编辑器内，由窗口内的预览浮在放置目标上方。
                        // 隐藏的 WebView 可能在指针越过窗口边缘后才就绪。
                        let should_show = (outside || shell_started) && !preview_failed
                            && (!shell_started || visible) && ready.load(Ordering::Acquire);
                        // 让抓取点始终对准指针，向内留出 24px 显示阴影。
                        let position = (
                            (f64::from(cursor.x) - offset_x - 24.0 * scale).round() as i32,
                            (f64::from(cursor.y) - offset_y - 24.0 * scale).round() as i32,
                        );
                        if should_show && previous_position != Some(position) {
                            if let Some(hwnd) = preview_hwnd {
                                // SAFETY: 监视线程在循环结束前一直持有该有效窗口。
                                // 直接移动 HWND，避免经 WebView 将操作排入主线程队列。
                                unsafe {
                                    SetWindowPos(
                                        hwnd,
                                        0,
                                        position.0,
                                        position.1,
                                        0,
                                        0,
                                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                                    );
                                }
                            }
                            previous_position = Some(position);
                        }
                        if should_show != visible {
                            if should_show {
                                match preview_window.show() {
                                    Ok(()) => {
                                        let _ = monitor_app.emit_to("main", "reader:native-preview-shown", &token);
                                    }
                                    Err(error) => {
                                        preview_failed = true;
                                        log::error!("[reader] Could not show drag preview: {error}");
                                        let _ = monitor_app.emit_to("main", "reader:native-preview-failed", &token);
                                    }
                                }
                            } else {
                                let _ = preview_window.hide();
                                let _ = monitor_app.emit_to("main", "reader:native-preview-hidden", &token);
                            }
                            visible = should_show && !preview_failed;
                        }
                    } else {
                        // 预览是可选的，预览窗口关闭后仍要继续拖拽。
                        visible = false;
                    }
                    if button_down && outside && !shell_started {
                        if let Some(handle) = shell_handle {
                            shell_started = true;
                            let _ = monitor_app.emit_to("main", "reader:native-drag-end", &token);
                            let shell_app = monitor_app.clone();
                            let path = document.path.clone();
                            let has_custom_preview = visible;
                            if let Err(error) = monitor_app.run_on_main_thread(move || {
                                let result = crate::file_drop::shell_drag(handle, std::path::Path::new(&path), has_custom_preview);
                                let (moved, error) = match result {
                                    Ok(moved) => (moved, None),
                                    Err(error) => (false, Some(error)),
                                };
                                let _ = shell_app.emit_to("main", "reader:shell-file-drag-result",
                                    serde_json::json!({ "path": path, "moved": moved, "error": error }));
                            }) {
                                let _ = monitor_app.emit_to("main", "reader:shell-file-drag-result",
                                    serde_json::json!({ "error": error.to_string() }));
                            }
                        }
                    }
                    if !button_down {
                        released_inside = !outside;
                        if outside && shell_handle.is_none() {
                            if visible {
                                if let Some((preview, _)) = monitor_app.state::<ReaderState>().previews.lock().unwrap().get(&preview_label) {
                                    document.opening = Some(ReaderOpening {
                                        x: f64::from(cursor.x) / scale - preview.offset_x,
                                        y: f64::from(cursor.y) / scale - preview.offset_y,
                                        preview: preview.clone(),
                                    });
                                }
                            }
                            let has_opening = document.opening.is_some();
                            let drop = ReaderDetachDrop {
                                document,
                                x: f64::from(cursor.x) / scale,
                                y: f64::from(cursor.y) / scale,
                            };
                            match monitor_app.emit_to("main", "reader:tab-detach-drop", drop) {
                                Ok(()) => handover = has_opening,
                                Err(error) => log::error!("[reader] Could not deliver detached tab: {error}"),
                            }
                        }
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(8));
                }

                let state = monitor_app.state::<ReaderState>();
                let hide_preview = {
                    let mut previews = state.previews.lock().unwrap();
                    if !handover && previews.get(&preview_label).is_some_and(|(_, flag)| Arc::ptr_eq(flag, &ready)) {
                        previews.remove(&preview_label);
                        true
                    } else { false }
                };
                if hide_preview {
                    if let Some(preview_window) = preview_window { let _ = preview_window.hide(); }
                }
                if !handover { discard_prepared_reader(&monitor_app, &token); }
                // 在窗口内松开指针时，由 WebView 完成放置和标签重排。
                if !shell_started && !released_inside {
                    let _ = monitor_app.emit_to("main", "reader:native-drag-end", &token);
                }
                let mut watchers = state.detach_watchers.lock().unwrap();
                if watchers
                    .get(&cleanup_label)
                    .is_some_and(|watcher| Arc::ptr_eq(watcher, &monitor_flag))
                {
                    watchers.remove(&cleanup_label);
                }
                drop(watchers);
                if handover {
                    // 若阅读器启动失败或卡住，超时后也要清理遗留的预览。
                    std::thread::sleep(Duration::from_secs(10));
                    close_preview_for_token(&monitor_app, &token);
                }
            });
        if let Err(error) = spawn {
            cancelled.store(true, Ordering::Release);
            app.state::<ReaderState>()
                .detach_watchers
                .lock()
                .unwrap()
                .remove(&label);
            // 线程创建失败时闭包已释放，改用窗口标签查找并隐藏缓存的预览。
            if let Some(preview) = app.get_webview_window(&failed_preview_label) {
                let _ = preview.hide();
            }
            app.state::<ReaderState>()
                .previews
                .lock()
                .unwrap()
                .remove(&failed_preview_label);
            return Err(error.to_string());
        }
        if let Some(preview) = warm_preview {
            let warm_app = app.clone();
            let warm_flag = Arc::clone(&cancelled);
            tauri::async_runtime::spawn(async move {
                if warm_flag.load(Ordering::Acquire) {
                    return;
                }
                let mut document = warm_document;
                document.prerender = true;
                document.opening = Some(ReaderOpening {
                    x: f64::from(origin.x) / scale,
                    y: f64::from(origin.y) / scale,
                    preview: preview.clone(),
                });
                match acquire_reader(&warm_app, document, None, None) {
                    Ok(label) => {
                        // 创建隐藏的 WebView 期间，拖拽监视线程可能已经结束。
                        let state = warm_app.state::<ReaderState>();
                        let watchers = state.detach_watchers.lock().unwrap();
                        let active = watchers
                            .get("main")
                            .is_some_and(|flag| Arc::ptr_eq(flag, &warm_flag))
                            && !warm_flag.load(Ordering::Acquire);
                        if active {
                            state
                                .prepared_readers
                                .lock()
                                .unwrap()
                                .insert(preview.token, label);
                        } else {
                            drop(watchers);
                            if let Some(window) = warm_app.get_webview_window(&label) {
                                let _ = window.close();
                            }
                        }
                    }
                    Err(error) => {
                        log::warn!("[reader] Could not pre-render dragged document: {error}")
                    }
                }
            });
        }
    }

    #[cfg(not(windows))]
    {
        let _ = (app, document, preview, shell_drop);
    }

    Ok(())
}

/// 读取当前窗口登记的拖拽数据，没有对应的预览会话时返回 None。
#[tauri::command]
pub fn drag_preview_bootstrap(app: AppHandle, window: WebviewWindow) -> Option<DragPreview> {
    app.state::<ReaderState>()
        .previews
        .lock()
        .unwrap()
        .get(window.label())
        .map(|(preview, _)| preview.clone())
}

/// 仅在窗口和拖拽令牌均匹配时标记预览就绪，避免迟到的回调显示下一次拖拽的内容。
#[tauri::command]
pub fn drag_preview_ready(app: AppHandle, window: WebviewWindow, token: String) {
    if let Some((preview, ready)) = app
        .state::<ReaderState>()
        .previews
        .lock()
        .unwrap()
        .get(window.label())
    {
        if preview.token == token {
            ready.store(true, Ordering::Release);
        }
    }
}

/// 向当前窗口的监视线程发出取消信号，由线程自行结束并清理本次拖拽。
#[tauri::command]
pub fn cancel_reader_tab_detach_watch(app: AppHandle, window: WebviewWindow) {
    if let Some(watcher) = app
        .state::<ReaderState>()
        .detach_watchers
        .lock()
        .unwrap()
        .get(window.label())
    {
        watcher.store(true, Ordering::Release);
    }
}

/// 隐藏与令牌匹配的预览，回收该次拖拽尚未接管的预渲染阅读器。
#[tauri::command]
pub fn close_drag_preview(app: AppHandle, token: String) {
    close_preview_for_token(&app, &token);
}

/// 仅关闭属于本次拖动的预览。
fn close_preview_for_token(app: &AppHandle, token: &str) {
    let state = app.state::<ReaderState>();
    let hide_preview = {
        let mut previews = state.previews.lock().unwrap();
        if previews
            .get("drag-preview")
            .is_some_and(|(preview, _)| preview.token == token)
        {
            previews.remove("drag-preview");
            true
        } else {
            false
        }
    };
    if hide_preview {
        if let Some(window) = app.get_webview_window("drag-preview") {
            let _ = window.hide();
        }
    }
    discard_prepared_reader(app, token);
}

/// 阅读器布局准备结果，指明是否激活展开及展开动画起点相对窗口的偏移。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderExpansion {
    offset_x: f64,
    offset_y: f64,
    activated: bool,
}

/// 显示阅读窗口。请求聚焦时还会清除预渲染状态，并在 Windows 上异步补充空闲窗口。
/// 显示或聚焦失败时返回窗口错误。
#[tauri::command]
pub fn reader_present(app: AppHandle, window: WebviewWindow, focus: bool) -> Result<(), String> {
    window.show().map_err(|error| error.to_string())?;
    if focus {
        if let Some(document) = app
            .state::<ReaderState>()
            .documents
            .lock()
            .unwrap()
            .get_mut(window.label())
        {
            document.opening = None;
            document.prerender = false;
        }
        window.set_focus().map_err(|error| error.to_string())?;
        #[cfg(windows)]
        {
            let warm_app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(main) = warm_app.get_webview_window("main") {
                    if let Err(error) = ensure_idle_reader(&warm_app, &main) {
                        log::warn!("[reader] Could not replenish warm reader: {error}");
                    }
                }
            });
        }
    }
    Ok(())
}

/// 在显示前准备阅读器布局。预渲染窗口返回未激活状态，Windows 拖出窗口完成定位后返回展开偏移。
/// 无需展开时返回 None，窗口的实际显示由 reader_present 负责。
#[tauri::command]
pub async fn reader_ready(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<ReaderExpansion>, String> {
    if app
        .state::<ReaderState>()
        .documents
        .lock()
        .unwrap()
        .get(window.label())
        .is_some_and(|document| document.prerender)
    {
        return Ok(Some(ReaderExpansion {
            offset_x: 0.0,
            offset_y: 0.0,
            activated: false,
        }));
    }
    let opening = app
        .state::<ReaderState>()
        .documents
        .lock()
        .unwrap()
        .get_mut(window.label())
        .and_then(|document| document.opening.clone());
    #[cfg(windows)]
    if let Some(opening) = opening {
        return tauri::async_runtime::spawn_blocking(move || {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER,
            };
            let scale = window.scale_factor().map_err(|error| error.to_string())?;
            let start = [
                opening.x * scale,
                opening.y * scale,
                opening.preview.width.max(32.0) * scale,
                opening.preview.height.max(20.0) * scale,
            ];
            let mut end = [start[0], start[1], 900.0 * scale, 720.0 * scale];
            if let Some(monitor) = window
                .current_monitor()
                .map_err(|error| error.to_string())?
            {
                end[2] = end[2].min(f64::from(monitor.size().width));
                end[3] = end[3].min(f64::from(monitor.size().height));
                // 展开锚点就是松手时卡片的左上角，不为容纳整窗而二次平移。
            }
            let hwnd = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
            // 趁窗口隐藏时一次调好大小，让 WebView 在固定尺寸的区域内展开。
            // SAFETY: 当前阅读器持有的 HWND 仍然有效。
            if unsafe {
                SetWindowPos(
                    hwnd,
                    0,
                    end[0].round() as i32,
                    end[1].round() as i32,
                    end[2].round() as i32,
                    end[3].round() as i32,
                    SWP_NOACTIVATE | SWP_NOZORDER,
                )
            } == 0
            {
                return Err(std::io::Error::last_os_error().to_string());
            }
            window
                .set_min_size(Some(tauri::LogicalSize::new(360.0, 240.0)))
                .map_err(|error| error.to_string())?;
            Ok(Some(ReaderExpansion {
                offset_x: (start[0] - end[0]) / scale,
                offset_y: (start[1] - end[1]) / scale,
                activated: true,
            }))
        })
        .await
        .map_err(|error| error.to_string())?;
    }
    #[cfg(not(windows))]
    let _ = opening;
    // 这里只准备布局，正文渲染完成后由 reader_present 显示窗口。
    Ok(None)
}

/// 确保主窗口可用。
fn ensure_main(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(main) = app.get_webview_window("main") {
        return Ok(main);
    }
    let builder = tauri::WebviewWindowBuilder::new(
        app,
        "main",
        WebviewUrl::App("index.html?editor=1".into()),
    )
    .title("MokiDown")
    .inner_size(1200.0, 800.0)
    .min_inner_size(800.0, 600.0)
    .decorations(false)
    .shadow(false)
    .visible(false);
    let main = crate::webview_defaults::app_window(builder)
        .build()
        .map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        crate::window_frame::configure(&main, true);
        crate::webview_defaults::prepare_editor_resize(&main);
    }
    Ok(main)
}

/// 先将文档加入交接队列，再创建或唤起主编辑器。已有主窗口处于阅读模式时切换到编辑页面。
/// 窗口操作失败会返回错误，已入队的文档仍可由编辑器接收。
pub fn open_in_editor(app: &AppHandle, document: ReaderDocument) -> Result<(), String> {
    let existing = app.get_webview_window("main").is_some();
    let main_is_reader = *app.state::<ReaderState>().main_is_reader.lock().unwrap();
    app.state::<ReaderState>()
        .handover
        .lock()
        .unwrap()
        .push(document);
    if main_is_reader || !existing {
        *app.state::<ReaderState>().main_is_reader.lock().unwrap() = false;
        let main = ensure_main(app)?;
        if existing {
            let mut url = main.url().map_err(|e| e.to_string())?;
            url.set_query(Some("editor=1"));
            main.navigate(url).map_err(|e| e.to_string())?;
        }
    } else {
        ensure_main(app)?
            .emit("reader:open-in-editor", ())
            .map_err(|e| e.to_string())?;
    }
    let main = ensure_main(app)?;
    main.show().map_err(|e| e.to_string())?;
    main.unminimize().map_err(|e| e.to_string())?;
    main.set_focus().map_err(|e| e.to_string())
}

/// 将当前阅读器的文档交给主编辑器，成功唤起后关闭独立阅读窗口。窗口未绑定文档时返回错误。
#[tauri::command]
pub async fn reader_return_to_editor(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let document = app
        .state::<ReaderState>()
        .documents
        .lock()
        .unwrap()
        .get(window.label())
        .cloned()
        .ok_or_else(|| "Reader document not found".to_string())?;
    open_in_editor(&app, document)?;
    if window.label() != "main" {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 主窗口一次取走并清空待交接的文档。其他窗口只能得到空列表。
#[tauri::command]
pub fn reader_editor_handover(app: AppHandle, window: WebviewWindow) -> Vec<ReaderDocument> {
    if window.label() != "main" {
        return Vec::new();
    }
    std::mem::take(&mut *app.state::<ReaderState>().handover.lock().unwrap())
}

/// 移除窗口的文档登记。主窗口退出时一并取消拖拽监视，关闭预览、预渲染和空闲窗口。
pub fn forget_window(app: &AppHandle, label: &str) {
    app.state::<ReaderState>()
        .documents
        .lock()
        .unwrap()
        .remove(label);
    if label == "main" {
        *app.state::<ReaderState>().main_is_reader.lock().unwrap() = false;
        if let Some(watcher) = app
            .state::<ReaderState>()
            .detach_watchers
            .lock()
            .unwrap()
            .get(label)
        {
            watcher.store(true, Ordering::Release);
        }
        if let Some(preview) = app.get_webview_window("drag-preview") {
            let _ = preview.close();
        }
        let prepared =
            std::mem::take(&mut *app.state::<ReaderState>().prepared_readers.lock().unwrap());
        for (_, label) in prepared {
            if let Some(window) = app.get_webview_window(&label) {
                let _ = window.close();
            }
        }
        let idle = app
            .state::<ReaderState>()
            .idle_reader
            .lock()
            .unwrap()
            .take();
        if let Some(label) = idle {
            if let Some(window) = app.get_webview_window(&label) {
                let _ = window.close();
            }
        }
    }
}

/// 启动完成后按关联偏好逐个打开外部文件，单个文件失败只记录日志。启动期间由引导流程接管。
pub fn route_associated_paths(app: &AppHandle, paths: Vec<String>) {
    if crate::startup::is_starting(app) {
        return;
    }
    if associated_reader_mode(app) {
        for path in paths {
            if let Err(error) = create_reader(app, from_path(path), None, None) {
                log::error!("[reader] Could not open associated document: {error}");
            }
        }
    } else {
        for path in paths {
            if let Err(error) = open_in_editor(app, from_path(path)) {
                log::error!("[reader] Could not open in editor: {error}");
            }
        }
    }
}

#[cfg(test)]
mod reader_lock_tests {
    use super::*;

    /// 验证并发预热无需等待窗口构建完成。
    #[test]
    fn concurrent_window_warmup_does_not_wait_on_the_builder() {
        let state = ReaderState::default();
        let permit = ReaderBuildPermit::acquire(&state.idle_building).unwrap();
        assert!(ReaderBuildPermit::acquire(&state.idle_building).is_none());
        // 等待窗口创建完成时，UI 回调仍可访问缓存。
        assert!(state.idle_reader.try_lock().is_ok());
        drop(permit);
        assert!(ReaderBuildPermit::acquire(&state.idle_building).is_some());
    }

    /// 验证创建失败后可以重试。
    #[test]
    fn failed_window_creation_releases_the_build_reservation() {
        let building = AtomicBool::new(false);
        let failed = || -> Result<(), ()> {
            let _permit = ReaderBuildPermit::acquire(&building).unwrap();
            Err(())
        };
        assert!(failed().is_err());
        assert!(ReaderBuildPermit::acquire(&building).is_some());
    }
}
