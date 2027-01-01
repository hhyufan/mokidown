use base64::{engine::general_purpose, Engine as _};
use encoding_rs::{Encoding, UTF_8};
use notify::{Event, EventKind, RecursiveMode, Watcher};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
#[cfg(unix)]
use std::fs::File;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
#[cfg(not(target_os = "android"))]
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
mod color_picker;
mod directory_index;
mod extensions;
mod file_drop;
mod history_move;
mod hotkeys;
mod html_preview;
mod inline_ai;
mod language_plugins;
mod lsp;
mod menu_clipboard;
#[cfg(windows)]
mod msvc;
#[cfg(windows)]
mod native_web_preview;
mod process;
mod reader;
mod resource_watch;
mod runtime_logs;
mod script_runner;
mod search;
mod startup;
mod startup_gate;
#[cfg(desktop)]
mod terminal;
mod text_file;
mod webview_defaults;
#[cfg(windows)]
mod window_frame;
#[cfg(windows)]
mod windows_external;
#[cfg(windows)]
mod windows_picker;
#[cfg(desktop)]
mod workspace_git;

/// 返回给前端的轻量级文件系统条目元数据，
/// 用于资源管理器界面展示文件和目录。
#[derive(Serialize, Deserialize, Debug, Clone)]
struct FileInfo {
    name: String,
    path: String,
    size: u64,
    is_file: bool,
    is_dir: bool,
    modified: u64,
    modified_ms: u64,
}

/// 文件读写与变更命令共用的标准化返回结构，
/// 便于 WebView 统一处理成功状态、元数据和可选内容。
#[derive(Serialize, Deserialize, Debug, Clone)]
struct FileOperationResult {
    success: bool,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    encoding: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    line_ending: Option<String>,
}

/// 返回给前端的二进制内容与预览元数据，
/// 适用于图片等非文本资源。
#[derive(Serialize, Deserialize, Debug, Clone)]
struct BinaryFileResult {
    content_base64: String,
    mime_type: String,
    size: u64,
}

/// 磁盘上的被监听文件发生变化时，发送给前端的事件载荷。
#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct FileChangeEvent {
    path: String,
    kind: String,
    modified_at: u64,
    size: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct RecoveryTabInput {
    recovery_id: String,
    tab_id: String,
    name: String,
    path: String,
    encoding: String,
    line_ending: String,
    last_saved_hash: String,
    recovery_hash: String,
    // 旧快照没有记录用户当时的选择，只允许手动确认。
    #[serde(default)]
    auto_save: bool,
    modified: bool,
    content: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct RecoverySnapshotInput {
    schema_version: u8,
    updated_at: u64,
    active_tab_id: Option<String>,
    tabs: Vec<RecoveryTabInput>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct RecoveryTabManifest {
    recovery_id: String,
    tab_id: String,
    name: String,
    path: String,
    encoding: String,
    line_ending: String,
    last_saved_hash: String,
    recovery_hash: String,
    // 旧快照没有记录用户当时的选择，只允许手动确认。
    #[serde(default)]
    auto_save: bool,
    modified: bool,
    content_file: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct RecoveryManifestV1 {
    schema_version: u8,
    updated_at: u64,
    active_tab_id: Option<String>,
    tabs: Vec<RecoveryTabManifest>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct RecoveredTab {
    #[serde(flatten)]
    meta: RecoveryTabManifest,
    content: String,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct RecoveredSnapshot {
    schema_version: u8,
    updated_at: u64,
    active_tab_id: Option<String>,
    tabs: Vec<RecoveredTab>,
}

/// 进程内共享的文件监听注册表，
/// 用于持有 `notify` watcher 句柄并记录每个文件最近一次观察到的修改时间。
struct FileWatcherState {
    watchers: HashMap<String, Box<dyn Watcher + Send>>,
}

/// 各个 Tauri 命令之间共享的全局监听状态。
///
/// 只要某个文件仍在被监听，对应的 `notify` watcher 句柄就必须持续被持有。
/// 这里的互斥锁同时也保护用于去重的时间戳，避免同一次保存触发重复的修改事件。
static FILE_WATCHER_STATE: Lazy<Arc<Mutex<FileWatcherState>>> = Lazy::new(|| {
    Arc::new(Mutex::new(FileWatcherState {
        watchers: HashMap::new(),
    }))
});

static DIAGNOSTIC_LOG_LOCK: Lazy<Mutex<()>> = Lazy::new(|| Mutex::new(()));
const DIAGNOSTIC_LOG_LIMIT: u64 = 2 * 1024 * 1024;
const DIAGNOSTIC_LOG_FILES: usize = 5;

/// 检测解码后文本内容的主要换行风格。
///
/// 结果会归一化为 `CRLF`、`CR` 或 `LF`，
/// 便于前端编辑器在保存时保持用户原有的换行约定。
fn detect_line_ending(content: &str) -> String {
    let crlf_count = content.matches("\r\n").count();
    let lf_count = content.matches('\n').count() - crlf_count;
    let cr_count = content.matches('\r').count() - crlf_count;

    if crlf_count > 0 && crlf_count >= lf_count && crlf_count >= cr_count {
        "CRLF".to_string()
    } else if cr_count > 0 && cr_count >= lf_count {
        "CR".to_string()
    } else {
        "LF".to_string()
    }
}

/// 将内容摘要编码为十六进制。
fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// 为原子写入选择独立临时路径。
fn unique_temp_path(target: &Path) -> Result<PathBuf, String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Target has no parent directory".to_string())?;
    let name = target
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("document");
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    Ok(parent.join(format!(".{name}.{nonce}.moki-recovery.tmp")))
}

/// 按平台语义替换原有文件。
#[cfg(windows)]
fn replace_existing_file(temp: &Path, target: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{ReplaceFileW, REPLACEFILE_IGNORE_MERGE_ERRORS};

    let target_wide: Vec<u16> = target.as_os_str().encode_wide().chain(Some(0)).collect();
    let temp_wide: Vec<u16> = temp.as_os_str().encode_wide().chain(Some(0)).collect();
    let result = unsafe {
        ReplaceFileW(
            target_wide.as_ptr(),
            temp_wide.as_ptr(),
            std::ptr::null(),
            REPLACEFILE_IGNORE_MERGE_ERRORS,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if result == 0 {
        Err(format!(
            "atomic replace failed: {}",
            std::io::Error::last_os_error()
        ))
    } else {
        Ok(())
    }
}

/// 将临时文件替换到原路径。
#[cfg(not(windows))]
fn replace_existing_file(temp: &Path, target: &Path) -> Result<(), String> {
    fs::rename(temp, target).map_err(|error| format!("atomic replace failed: {error}"))
}

/// 在目标目录内写入并同步临时文件，再替换原文件。写入失败时错误信息带有临时路径，便于查找恢复副本。
fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Target has no parent directory".to_string())?;
    fs::create_dir_all(parent).map_err(|error| format!("Failed to create directory: {error}"))?;
    let temp = unique_temp_path(target)?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|error| {
            format!(
                "Failed to create recovery file in {}: {error}",
                parent.display()
            )
        })?;
    let write_result = (|| -> Result<(), String> {
        #[cfg(unix)]
        if let Ok(metadata) = target.metadata() {
            file.set_permissions(metadata.permissions())
                .map_err(|error| error.to_string())?;
        }
        file.write_all(bytes)
            .map_err(|error| format!("Failed to write recovery file: {error}"))?;
        file.sync_all()
            .map_err(|error| format!("Failed to flush recovery file: {error}"))?;
        drop(file);

        if target.exists() {
            replace_existing_file(&temp, target)?;
        } else {
            fs::rename(&temp, target)
                .map_err(|error| format!("Failed to move recovery file into place: {error}"))?;
        }

        #[cfg(unix)]
        File::open(parent)
            .and_then(|directory| directory.sync_all())
            .map_err(|error| format!("Failed to flush destination directory: {error}"))?;
        Ok(())
    })();

    write_result.map_err(|error| format!("{error}; recovery copy: {}", temp.display()))
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum SettingsDocumentKind {
    ImageHost,
    LanguagePlugins,
    ServicePlugins,
    LocalSettings,
}

#[derive(Serialize)]
struct SettingsDocument {
    path: PathBuf,
    content: String,
}

/// 读取已保存的设置文档。
fn read_settings_document(path: &Path) -> Result<Option<String>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("{}: {error}", path.display())),
    };
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err(format!("Invalid settings document: {}", path.display()));
    }
    text_file::read(path)
        .map(|text| Some(text.content))
        .map_err(|error| format!("{}: {}", path.display(), error.message))
}

/// 首次访问时初始化设置文档。
fn load_or_create_settings_document(
    root: &Path,
    previous_roots: &[PathBuf],
    filename: &str,
    seed: &str,
) -> Result<SettingsDocument, String> {
    static INIT: Mutex<()> = Mutex::new(());
    let _guard = INIT.lock().map_err(|error| error.to_string())?;
    let path = root.join(filename);
    if let Some(content) = read_settings_document(&path)? {
        return Ok(SettingsDocument { path, content });
    }
    let mut content = None;
    for previous in previous_roots
        .iter()
        .filter(|previous| previous.as_path() != root)
    {
        content = read_settings_document(&previous.join(filename))?;
        if content.is_some() {
            break;
        }
    }
    let content = content.unwrap_or_else(|| seed.to_owned());
    let mut directory = fs::DirBuilder::new();
    directory.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        directory.mode(0o700);
    }
    directory
        .create(root)
        .map_err(|error| format!("{}: {error}", root.display()))?;
    atomic_write(&path, content.as_bytes())
        .map_err(|error| format!("{}: {error}", path.display()))?;
    Ok(SettingsDocument { path, content })
}

/// 打开指定种类的设置文档，返回实际文件路径和未解析的正文。
/// 自定义目录必须为已存在的绝对目录，未指定时使用平台默认位置，文件统一放在 editor-settings 子目录。
/// 目标缺失时优先沿用可迁移的旧内容，再回退到初始文本。拒绝将符号链接或非普通文件作为设置文档。
#[tauri::command]
async fn open_settings_document(
    app: tauri::AppHandle,
    kind: SettingsDocumentKind,
    seed: String,
    directory: Option<PathBuf>,
) -> Result<SettingsDocument, String> {
    let filename = match kind {
        SettingsDocumentKind::ImageHost => "image-host.jsonc",
        SettingsDocumentKind::LanguagePlugins => "language-plugins.jsonc",
        SettingsDocumentKind::ServicePlugins => "service-plugin-sources.jsonc",
        SettingsDocumentKind::LocalSettings => "local-settings.jsonc",
    };
    #[cfg(all(windows, debug_assertions))]
    let (default_root, mut previous_roots) = (editor_data_dir(&app), Vec::new());
    #[cfg(not(all(windows, debug_assertions)))]
    let config_root = app.path().app_config_dir();
    #[cfg(all(windows, not(debug_assertions)))]
    let (default_root, mut previous_roots) = (
        app.path().app_local_data_dir(),
        config_root
            .ok()
            .map(|path| path.join("editor-settings"))
            .into_iter()
            .collect::<Vec<_>>(),
    );
    #[cfg(not(windows))]
    let (default_root, mut previous_roots) = (config_root, Vec::new());
    let root = match directory {
        Some(directory) if directory.is_absolute() && directory.is_dir() => {
            if let Ok(default) = default_root {
                previous_roots.insert(0, default.join("editor-settings"));
            }
            directory
        }
        Some(_) => return Err("Invalid settings directory".into()),
        None => default_root.map_err(|error| error.to_string())?,
    }
    .join("editor-settings");
    tauri::async_runtime::spawn_blocking(move || {
        load_or_create_settings_document(&root, &previous_roots, filename, &seed)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 在后台读取普通文本文件，返回解码后的正文、原路径、编码和换行符类型。
/// md、markdown、mdx 文件上限为 64 MiB，其他文件为 20 MiB。不可读、超限、二进制或编码无效时返回分类错误。
#[tauri::command]
async fn read_file_content(path: String) -> Result<FileOperationResult, text_file::TextFileError> {
    tauri::async_runtime::spawn_blocking(move || {
        let text = text_file::read(Path::new(&path))?;
        let line_ending = detect_line_ending(&text.content);
        Ok(FileOperationResult {
            success: true,
            message: "File read successfully".to_string(),
            content: Some(text.content),
            file_path: Some(path),
            file_name: None,
            encoding: Some(text.encoding),
            line_ending: Some(line_ending),
        })
    })
    .await
    .map_err(|_| text_file::TextFileError::new("unreadable"))?
}

/// 读取文件开头的原始字节，供预览和插件识别内容。请求长度截到 64 KiB，文件更短时只返回实际读到的字节。
#[tauri::command]
async fn read_file_head(path: String, limit: u32) -> Result<Vec<u8>, String> {
    use std::io::Read;
    const MAX_HEAD: u32 = 64 * 1024;
    let take = limit.min(MAX_HEAD);
    let file = fs::File::open(&path).map_err(|e| format!("Failed to open file: {e}"))?;
    let mut buffer = Vec::with_capacity(take as usize);
    file.take(take as u64)
        .read_to_end(&mut buffer)
        .map_err(|e| format!("Failed to read file head: {e}"))?;
    Ok(buffer)
}

/// 按文本编辑器的文件类型与大小限制检查路径，并解码最多 8 KiB 的文件头。
/// 用于开始监听前筛查不可读或非文本文件，通过检查不保证余下内容能完整解码。
#[tauri::command]
async fn check_file_text_head(path: String) -> Result<(), text_file::TextFileError> {
    text_file::check_head(Path::new(&path))
}

/// 根据路径扩展名推断二进制文件预览所需的 MIME 类型。
fn guess_mime_from_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

/// 读取二进制文件，返回 Base64 正文、原始字节数和按扩展名推断的 MIME 类型。
/// 指定字节上限时最多额外读取一个字节判断是否超限，超限返回 too-large。省略上限会读取完整文件。
#[tauri::command]
async fn read_binary_file(
    path: String,
    max_bytes: Option<u64>,
) -> Result<BinaryFileResult, String> {
    let file_path = Path::new(&path);
    let read_error = |error| format!("Failed to read binary file: {error}");
    let bytes = if let Some(limit) = max_bytes {
        use std::io::Read;
        let mut bytes = Vec::new();
        fs::File::open(file_path)
            .map_err(read_error)?
            .take(limit.saturating_add(1))
            .read_to_end(&mut bytes)
            .map_err(read_error)?;
        if bytes.len() as u64 > limit {
            return Err("too-large".into());
        }
        bytes
    } else {
        fs::read(file_path).map_err(read_error)?
    };
    Ok(BinaryFileResult {
        content_base64: general_purpose::STANDARD.encode(&bytes),
        mime_type: guess_mime_from_path(file_path).to_string(),
        size: bytes.len() as u64,
    })
}

/// 为剪贴板下载 HTTP(S) 资源，返回 Base64 内容、字节数和响应声明的 MIME 类型。
/// 请求超时为 20 秒，响应正文上限为 32 MiB。下载失败或超限时返回错误，不直接写入剪贴板。
#[tauri::command]
async fn download_clipboard_image(url: String) -> Result<BinaryFileResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        const LIMIT: u64 = 32 * 1024 * 1024;
        let url = reqwest::Url::parse(&url).map_err(|error| error.to_string())?;
        if !matches!(url.scheme(), "http" | "https") {
            return Err("Image URL must use HTTP or HTTPS".into());
        }
        let response = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .and_then(|client| client.get(url).send())
            .and_then(reqwest::blocking::Response::error_for_status)
            .map_err(|error| error.to_string())?;
        let mime_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_owned();
        let mut bytes = Vec::new();
        response
            .take(LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| error.to_string())?;
        if bytes.len() as u64 > LIMIT {
            return Err("Image exceeds the 32 MiB clipboard download limit".into());
        }
        Ok(BinaryFileResult {
            size: bytes.len() as u64,
            content_base64: general_purpose::STANDARD.encode(bytes),
            mime_type,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 按本地规则把图片上传到图床，返回最终 URL。
fn upload_image_blocking(
    rule: serde_json::Value,
    filename: String,
    mime: String,
    content_base64: String,
) -> Result<String, String> {
    let url = rule
        .get("url")
        .and_then(|value| value.as_str())
        .ok_or_else(|| "image rule is missing url".to_string())?;
    let method = rule
        .get("method")
        .and_then(|value| value.as_str())
        .unwrap_or("POST");
    let file_field = rule
        .get("fileField")
        .and_then(|value| value.as_str())
        .unwrap_or("file");
    let response_path = rule
        .get("responsePath")
        .and_then(|value| value.as_str())
        .unwrap_or("data.url");
    let url = url.replace("{filename}", &filename);
    let bytes = general_purpose::STANDARD
        .decode(content_base64.as_bytes())
        .map_err(|e| format!("Invalid image base64: {e}"))?;
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let mut request = client.request(
        reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?,
        url.as_str(),
    );
    if let Some(headers) = rule.get("headers").and_then(|value| value.as_object()) {
        for (key, value) in headers {
            if let Some(value) = value.as_str() {
                request = request.header(key.as_str(), value);
            }
        }
    }
    let body_mode = rule
        .get("body")
        .and_then(|value| value.as_str())
        .unwrap_or("multipart");
    let safe_name = filename.replace(['"', '\r', '\n'], "");
    let response = match body_mode {
        "json-base64" => {
            let data_uri = format!("data:{mime};base64,{content_base64}");
            let body = serde_json::json!({ file_field: data_uri });
            request.json(&body).send()
        }
        "raw-binary" => request
            .header(reqwest::header::CONTENT_TYPE, mime.as_str())
            .body(bytes)
            .send(),
        _ => {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.as_millis())
                .unwrap_or(0);
            let boundary = format!("----mokidown{stamp}");
            let mut body = Vec::new();
            body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
            body.extend_from_slice(
                format!(
                    "Content-Disposition: form-data; name=\"{file_field}\"; filename=\"{safe_name}\"\r\n"
                )
                .as_bytes(),
            );
            body.extend_from_slice(format!("Content-Type: {mime}\r\n\r\n").as_bytes());
            body.extend_from_slice(&bytes);
            body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
            request
                .header(
                    reqwest::header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(body)
                .send()
        }
    }
    .map_err(|e| format!("Image upload failed: {e}"))?;
    let status = response.status();
    let text = response
        .text()
        .map_err(|e| format!("Image upload response failed: {e}"))?;
    if !status.is_success() {
        return Err(format!("Image upload failed: {status} {text}"));
    }
    let json: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| format!("Image upload response is not JSON: {e}"))?;
    let value = json_path(&json, response_path)
        .ok_or_else(|| format!("Image upload response has no {response_path}: {text}"))?;
    value
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| format!("Image upload response {response_path} is not a string"))
}

/// 定位对应的 JSON 持久化文件。
fn json_path<'a>(value: &'a serde_json::Value, path: &str) -> Option<&'a serde_json::Value> {
    let mut current = value;
    for segment in path.split('.') {
        let mut name = segment;
        let mut index = None;
        if let Some(open) = segment.find('[') {
            if segment.ends_with(']') {
                name = &segment[..open];
                index = segment[open + 1..segment.len() - 1].parse::<usize>().ok();
            }
        }
        if !name.is_empty() {
            current = current.get(name)?;
        }
        if let Some(index) = index {
            current = current.get(index)?;
        }
    }
    Some(current)
}

/// 按图床规则上传 Base64 图片，默认使用 POST 和 multipart，也可发送原始字节或含数据地址的 JSON。
/// 从成功响应的 JSON 中按配置路径提取字符串，默认读取 data.url。解码失败、请求失败或字段无效时返回错误。
#[tauri::command]
async fn upload_image(
    rule: serde_json::Value,
    filename: String,
    mime: String,
    content_base64: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        upload_image_blocking(rule, filename, mime, content_base64)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 解码标准 Base64 内容并写入目标文件，按需创建父目录，已有文件会被覆盖。解码失败时不执行文件操作。
#[tauri::command]
async fn write_binary_file(path: String, content_base64: String) -> Result<(), String> {
    let bytes = general_purpose::STANDARD
        .decode(content_base64)
        .map_err(|e| format!("Invalid base64 content: {}", e))?;
    atomic_write(Path::new(&path), &bytes)
}

/// 默认将文本按 UTF-8 原子写入目标，必要时创建父目录。
/// 仅创建模式要求正文为空且父目录已存在，目标重名时返回错误，避免覆盖已有文件。
#[tauri::command]
async fn write_file_content(
    path: String,
    content: String,
    create_only: Option<bool>,
) -> Result<(), String> {
    if create_only == Some(true) {
        // 新建空文件只需独占创建，无需临时文件和替换操作。
        if !content.is_empty() {
            return Err("Expected an empty file".to_string());
        }
        return OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map(|_| ())
            .map_err(|error| error.to_string());
    }
    atomic_write(Path::new(&path), content.as_bytes())
}

/// 按原编码将编辑内容转换为字节。
fn encode_file_content(content: &str, target_encoding: &str) -> Result<(Vec<u8>, String), String> {
    let encoding_obj = Encoding::for_label(target_encoding.as_bytes()).unwrap_or(UTF_8);
    let target_upper = target_encoding.to_ascii_uppercase();
    let code_page = target_upper
        .strip_prefix("CP")
        .and_then(|value| value.parse::<u32>().ok());
    let bytes = match target_upper.as_str() {
        "UTF-8-BOM" => [text_file::UTF8_BOM, content.as_bytes()].concat(),
        "UTF-16LE" => text_file::encode_utf16(content, true),
        "UTF-16BE" => text_file::encode_utf16(content, false),
        _ if code_page.is_some() => {
            #[cfg(windows)]
            {
                text_file::encode_code_page(content, code_page.unwrap())?
            }
            #[cfg(not(windows))]
            {
                return Err(format!("Unsupported encoding: {target_encoding}"));
            }
        }
        _ => {
            let (bytes, _, had_errors) = encoding_obj.encode(content);
            if had_errors {
                return Err(format!("Text cannot be represented in {target_encoding}"));
            }
            bytes.into_owned()
        }
    };
    let encoding = if target_upper == "UTF-8-BOM" || code_page.is_some() {
        target_upper
    } else if encoding_obj.name() == "gb18030" {
        "GB18030".to_owned()
    } else {
        encoding_obj.name().to_owned()
    };
    Ok((bytes, encoding))
}

/// 按指定编码保存文本，默认使用 UTF-8，成功时返回文件路径、名称、实际编码及换行符类型。
/// 编码转换失败会直接返回错误。路径为空、创建目录或写入失败时返回操作结果，调用方须检查 success 字段。
#[tauri::command]
async fn save_file(
    file_path: String,
    content: String,
    encoding: Option<String>,
) -> Result<FileOperationResult, String> {
    if file_path.is_empty() {
        return Ok(FileOperationResult {
            success: false,
            message: "No valid file path provided".to_string(),
            content: None,
            file_path: None,
            file_name: None,
            encoding: None,
            line_ending: None,
        });
    }

    let path = Path::new(&file_path);
    if let Some(parent) = path.parent() {
        if let Err(e) = fs::create_dir_all(parent) {
            return Ok(FileOperationResult {
                success: false,
                message: format!("Failed to create directory: {}", e),
                content: None,
                file_path: None,
                file_name: None,
                encoding: None,
                line_ending: None,
            });
        }
    }

    let target_encoding = encoding.as_deref().unwrap_or("UTF-8");
    let (encoded_bytes, saved_encoding) = encode_file_content(&content, target_encoding)?;

    match atomic_write(path, &encoded_bytes) {
        Ok(_) => {
            let file_name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("unknown")
                .to_string();

            Ok(FileOperationResult {
                success: true,
                message: "File saved successfully".to_string(),
                content: None,
                file_path: Some(file_path),
                file_name: Some(file_name),
                encoding: Some(saved_encoding),
                line_ending: Some(detect_line_ending(&content)),
            })
        }
        Err(e) => Ok(FileOperationResult {
            success: false,
            message: format!("Failed to save file: {}", e),
            content: None,
            file_path: None,
            file_name: None,
            encoding: None,
            line_ending: None,
        }),
    }
}

/// 解析编辑器私有数据目录。Windows 调试构建与隔离的 WebView 配置共用开发缓存位置，不重定向用户选择的文档。
fn editor_data_dir(_app: &AppHandle) -> tauri::Result<PathBuf> {
    #[cfg(all(windows, debug_assertions))]
    {
        Ok(development_cache_dir().join("desktop-data"))
    }
    #[cfg(not(all(windows, debug_assertions)))]
    _app.path().app_data_dir()
}

/// 本地历史快照目录：同一文件按绝对路径的 sha256 分组。
/// 每个文档一个子目录，避免路径转义与跨文件污染。
fn history_directory(app: &AppHandle, file_path: &str) -> Result<PathBuf, String> {
    editor_data_dir(app)
        .map(|path| history_move::directory(&path.join("history"), file_path))
        .map_err(|error| format!("Failed to resolve history directory: {error}"))
}

/// 单个文档保留的历史快照数量上限，超出后裁剪最旧的。
const HISTORY_MAX_SNAPSHOTS: usize = 100;
static HISTORY_WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize)]
struct HistoryRollback {
    restored_from: u64,
}

/// 读取目录下所有快照时间戳（文件名即为毫秒时间戳）。
fn list_history_timestamps(dir: &Path) -> Result<Vec<u64>, String> {
    let mut timestamps = Vec::new();
    for entry in fs::read_dir(dir).map_err(|error| format!("Failed to read history: {error}"))? {
        let entry = entry.map_err(|error| format!("Failed to read history entry: {error}"))?;
        if let Ok(ts) = entry.file_name().to_string_lossy().parse::<u64>() {
            timestamps.push(ts);
        }
    }
    Ok(timestamps)
}

/// 历史去重只忽略空行（含仅由空格/制表符构成的行）。
/// 非空行保留原文比较，避免把代码缩进、字符串空格或实际折行误判为未变化。
fn same_ignoring_blank_lines(previous: &str, current: &str) -> bool {
    previous
        .lines()
        .filter(|line| !line.trim().is_empty())
        .eq(current.lines().filter(|line| !line.trim().is_empty()))
}

/// 记录一次快照：普通记录去重，首次打开的 force 记录忽略内容差异，均裁剪到上限。
/// 返回是否真正写入了新快照，供上层决定是否通知前端刷新。
fn capture_history(
    app: &AppHandle,
    file_path: &str,
    content: &str,
    force: bool,
    restored_from: Option<u64>,
) -> Result<bool, String> {
    let dir = history_directory(app, file_path)?;
    capture_file_history_in(Path::new(file_path), &dir, content, force, restored_from)
}

/// 在指定存储位置创建文件历史。
fn capture_file_history_in(
    file_path: &Path,
    dir: &Path,
    content: &str,
    force: bool,
    restored_from: Option<u64>,
) -> Result<bool, String> {
    // 插件、回滚和关闭文件等入口共用编辑器的受限读取检查，跳过不符合要求的文档，避免创建无效历史目录。
    if content.len() as u64 > text_file::MAX_TEXT_BYTES || text_file::read(file_path).is_err() {
        return Ok(false);
    }
    match restored_from {
        Some(source) => capture_history_with_source(dir, content, force, Some(source)),
        None => capture_history_in(dir, content, force),
    }
}

/// 向指定目录写入历史快照。
fn capture_history_in(dir: &Path, content: &str, force: bool) -> Result<bool, String> {
    capture_history_with_source(dir, content, force, None)
}

/// 为历史记录附带操作来源。
fn capture_history_with_source(
    dir: &Path,
    content: &str,
    force: bool,
    restored_from: Option<u64>,
) -> Result<bool, String> {
    let _write = HISTORY_WRITE_LOCK
        .lock()
        .map_err(|error| error.to_string())?;
    let force = force || restored_from.is_some();
    fs::create_dir_all(dir)
        .map_err(|error| format!("Failed to create history directory: {error}"))?;

    let mut timestamps = list_history_timestamps(dir)?;
    timestamps.sort_unstable();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    if let Some(last) = timestamps.last().filter(|_| !force) {
        if let Ok(previous) = fs::read_to_string(dir.join(last.to_string())) {
            if previous == content {
                return Ok(false); // 逐字节相同，无需任何写入。
            }
            if same_ignoring_blank_lines(&previous, content) {
                // 仅增删空行时忽略本次记录，也不覆写已有历史版本。
                return Ok(false);
            }
        }
    }

    // 同一毫秒内的强制记录也必须保留为独立版本，不能覆盖原来的快照。
    let timestamp = timestamps
        .last()
        .map_or(now, |last| now.max(last.saturating_add(1)));
    atomic_write(&dir.join(timestamp.to_string()), content.as_bytes())?;
    if let Some(restored_from) = restored_from {
        let metadata = serde_json::to_vec(&HistoryRollback { restored_from })
            .map_err(|error| error.to_string())?;
        if let Err(error) = atomic_write(&dir.join(format!("{timestamp}.meta.json")), &metadata) {
            let _ = fs::remove_file(dir.join(timestamp.to_string()));
            return Err(error);
        }
    }

    if timestamps.len() + 1 > HISTORY_MAX_SNAPSHOTS {
        timestamps.sort_unstable();
        let excess = timestamps.len() + 1 - HISTORY_MAX_SNAPSHOTS;
        for ts in timestamps.iter().take(excess) {
            let _ = fs::remove_file(dir.join(ts.to_string()));
            let _ = fs::remove_file(dir.join(format!("{ts}.meta.json")));
        }
    }
    Ok(true)
}

/// 历史列表项：时间戳 + 字节数，用于时间线展示（不读正文）。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HistoryEntry {
    timestamp: u64,
    bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    original_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    restored_from: Option<u64>,
}

/// 按文件路径查询本地历史，返回按时间倒序排列的时间戳、快照字节数和可选回滚来源。
/// 尚无历史目录时返回空列表，无需读取各版本的正文。
#[tauri::command]
async fn history_list(app: AppHandle, file_path: String) -> Result<Vec<HistoryEntry>, String> {
    let dir = history_directory(&app, &file_path)?;
    list_history_entries(&dir)
}

/// 读取可用的历史版本列表。
fn list_history_entries(dir: &Path) -> Result<Vec<HistoryEntry>, String> {
    if !dir.exists() {
        return Ok(Vec::new());
    }
    // 旧索引损坏不应阻止查看仍可用的快照。
    let mut origins = history_move::origins(dir).unwrap_or_default();
    let mut entries = Vec::new();
    for ts in list_history_timestamps(dir)? {
        if let Ok(meta) = fs::metadata(dir.join(ts.to_string())) {
            let restored_from = fs::read(dir.join(format!("{ts}.meta.json")))
                .ok()
                .and_then(|bytes| serde_json::from_slice::<HistoryRollback>(&bytes).ok())
                .map(|metadata| metadata.restored_from);
            entries.push(HistoryEntry {
                timestamp: ts,
                bytes: meta.len(),
                original_path: origins.remove(&ts),
                restored_from,
            });
        }
    }
    // 按时间倒序：用 Reverse 让 sort_by_key 表达降序，比 sort_by 里手写 cmp 更直白。
    entries.sort_by_key(|entry| std::cmp::Reverse(entry.timestamp));
    Ok(entries)
}

/// 读取指定文件和时间戳对应的 UTF-8 历史快照。版本不存在或不可读时返回错误，不改动当前文件。
#[tauri::command]
async fn history_read(app: AppHandle, file_path: String, timestamp: u64) -> Result<String, String> {
    let dir = history_directory(&app, &file_path)?;
    fs::read_to_string(dir.join(timestamp.to_string()))
        .map_err(|error| format!("Failed to read history snapshot: {error}"))
}

/// 为给定路径记录本地历史，可附回滚来源时间戳。只有新建版本时才返回 true 并发送 history-changed 事件。
/// 普通记录忽略相同内容及仅增删空行的变更。强制记录可跳过去重，但仍跳过超过 20 MiB 或源文件无法按文本读取的情况。
#[tauri::command]
async fn history_capture(
    app: AppHandle,
    file_path: String,
    content: String,
    force: Option<bool>,
    restored_from: Option<u64>,
) -> Result<bool, String> {
    let written = capture_history(
        &app,
        &file_path,
        &content,
        force.unwrap_or(false),
        restored_from,
    )?;
    if written {
        let _ = app.emit("history-changed", &HistoryChangeEvent { path: file_path });
    }
    Ok(written)
}

/// 删除指定文件对应的整个本地历史目录，包含快照和回滚来源。原文件不受影响，历史目录不存在时视为成功。
#[tauri::command]
async fn history_clear(app: AppHandle, file_path: String) -> Result<(), String> {
    let _guard = HISTORY_WRITE_LOCK
        .lock()
        .map_err(|error| error.to_string())?;
    let dir = history_directory(&app, &file_path)?;
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|error| format!("Failed to clear history: {error}"))?;
    }
    Ok(())
}

/// 历史快照新增事件：保存后告诉前端刷新当前文件的时间线。
#[derive(Serialize, Clone)]
struct HistoryChangeEvent {
    path: String,
}

/// 目录内容变化事件：外部增删改时告诉前端刷新资源管理器。
#[derive(Serialize, Clone)]
struct DirectoryChangeEvent {
    dir: String,
    paths: Vec<String>,
    created: bool,
}

/// 目录监听表：目录路径 → 该目录的 watcher。
type DirectoryWatchers = Arc<Mutex<HashMap<String, Box<dyn Watcher + Send>>>>;

/// 目录级监听状态：按目录路径管理 watcher，避免与文件级监听混用。
static DIRECTORY_WATCHER_STATE: Lazy<DirectoryWatchers> =
    Lazy::new(|| Arc::new(Mutex::new(HashMap::new())));

/// 监听目录直接子项的创建、移除和重命名，通过 directory-changed 通知前端，普通内容写入不会触发整目录刷新。
/// 仅接受现有目录。成功后替换同一路径的旧监听，创建或启动监听失败时返回错误。
#[tauri::command]
async fn start_directory_watching(app: AppHandle, dir_path: String) -> Result<bool, String> {
    let path = PathBuf::from(&dir_path);
    if !path.is_dir() {
        return Err("Not a directory".to_string());
    }
    let app_clone = app.clone();
    let dir_clone = dir_path.clone();
    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        if let Ok(event) = res {
            let relevant = matches!(
                event.kind,
                EventKind::Create(_)
                    | EventKind::Remove(_)
                    | EventKind::Modify(notify::event::ModifyKind::Name(_))
            );
            if relevant {
                let _ = app_clone.emit(
                    "directory-changed",
                    &DirectoryChangeEvent {
                        dir: dir_clone.clone(),
                        paths: event
                            .paths
                            .iter()
                            .map(|path| path.to_string_lossy().into_owned())
                            .collect(),
                        created: matches!(event.kind, EventKind::Create(_)),
                    },
                );
            }
        }
    })
    .map_err(|error| format!("Failed to create directory watcher: {error}"))?;

    watcher
        .watch(&path, RecursiveMode::NonRecursive)
        .map_err(|error| format!("Failed to watch directory: {error}"))?;

    DIRECTORY_WATCHER_STATE
        .lock()
        .unwrap()
        .insert(dir_path, Box::new(watcher));
    Ok(true)
}

/// 按启动时提供的目录路径移除监听。返回是否实际移除了监听器，重复停止返回 false。
#[tauri::command]
async fn stop_directory_watching(dir_path: String) -> Result<bool, String> {
    Ok(DIRECTORY_WATCHER_STATE
        .lock()
        .unwrap()
        .remove(&dir_path)
        .is_some())
}

/// 定位崩溃恢复数据目录。
fn recovery_directory(app_handle: &AppHandle) -> Result<PathBuf, String> {
    editor_data_dir(app_handle)
        .map(|path| path.join("recovery"))
        .map_err(|error| format!("Failed to resolve recovery directory: {error}"))
}

/// 写入第 1 版草稿恢复快照。逐项核对非空的正文摘要，按恢复标识保存草稿，最后原子替换清单并清理未引用的草稿。
/// 版本不支持、摘要不符或写入失败时返回错误。各文件分别写入，失败时可能已有部分草稿写入磁盘。
#[tauri::command]
async fn write_recovery_snapshot(
    app_handle: AppHandle,
    snapshot: RecoverySnapshotInput,
) -> Result<(), String> {
    write_recovery_snapshot_in(&recovery_directory(&app_handle)?, snapshot)
}

/// 先按标识和正文摘要保存各版本，再原子切换清单。中途失败时，旧清单仍然引用原来的正文。
fn write_recovery_snapshot_in(
    directory: &Path,
    snapshot: RecoverySnapshotInput,
) -> Result<(), String> {
    if snapshot.schema_version != 1 {
        return Err("Unsupported recovery schema version".to_string());
    }
    fs::create_dir_all(directory)
        .map_err(|error| format!("Failed to create recovery directory: {error}"))?;

    let mut keep_files = std::collections::HashSet::new();
    let mut manifest_tabs = Vec::with_capacity(snapshot.tabs.len());
    for tab in snapshot.tabs {
        let content_hash = sha256_hex(tab.content.as_bytes());
        if !tab.recovery_hash.is_empty() && tab.recovery_hash != content_hash {
            return Err(format!("Recovery hash mismatch for tab {}", tab.tab_id));
        }
        let key = format!("{}:{content_hash}", tab.recovery_id);
        let content_file = format!("{}.draft", sha256_hex(key.as_bytes()));
        atomic_write(&directory.join(&content_file), tab.content.as_bytes())?;
        keep_files.insert(content_file.clone());
        manifest_tabs.push(RecoveryTabManifest {
            recovery_id: tab.recovery_id,
            tab_id: tab.tab_id,
            name: tab.name,
            path: tab.path,
            encoding: tab.encoding,
            line_ending: tab.line_ending,
            last_saved_hash: tab.last_saved_hash,
            recovery_hash: content_hash,
            auto_save: tab.auto_save,
            modified: tab.modified,
            content_file,
        });
    }

    let manifest = RecoveryManifestV1 {
        schema_version: 1,
        updated_at: snapshot.updated_at,
        active_tab_id: snapshot.active_tab_id,
        tabs: manifest_tabs,
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)
        .map_err(|error| format!("Failed to serialize recovery manifest: {error}"))?;
    atomic_write(&directory.join("manifest.json"), &manifest_bytes)?;

    if let Ok(entries) = fs::read_dir(directory) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(".draft") && !keep_files.contains(&name) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    Ok(())
}

/// 按恢复清单读取草稿和活动标签信息。无清单时返回 None，清单不可读、解析失败或版本不支持时返回错误。
/// 单个草稿缺失、不可读或摘要不匹配时跳过该项，保留其他可恢复的内容。
#[tauri::command]
async fn read_recovery_snapshot(
    app_handle: AppHandle,
) -> Result<Option<RecoveredSnapshot>, String> {
    read_recovery_snapshot_in(&recovery_directory(&app_handle)?)
}

/// 以最后提交的清单为准，忽略未提交的新版本和校验失败的正文。
fn read_recovery_snapshot_in(directory: &Path) -> Result<Option<RecoveredSnapshot>, String> {
    let manifest_path = directory.join("manifest.json");
    if !manifest_path.exists() {
        return Ok(None);
    }
    let manifest: RecoveryManifestV1 = serde_json::from_slice(
        &fs::read(&manifest_path)
            .map_err(|error| format!("Failed to read recovery manifest: {error}"))?,
    )
    .map_err(|error| format!("Failed to parse recovery manifest: {error}"))?;
    if manifest.schema_version != 1 {
        return Err("Unsupported recovery schema version".to_string());
    }

    let tabs = manifest
        .tabs
        .into_iter()
        .filter_map(|meta| {
            let content = fs::read_to_string(directory.join(&meta.content_file)).ok()?;
            if sha256_hex(content.as_bytes()) != meta.recovery_hash {
                return None;
            }
            Some(RecoveredTab { meta, content })
        })
        .collect();
    Ok(Some(RecoveredSnapshot {
        schema_version: manifest.schema_version,
        updated_at: manifest.updated_at,
        active_tab_id: manifest.active_tab_id,
        tabs,
    }))
}

/// 清除恢复目录下的文件，保留目录本身及其子目录。目录已不存在时视为成功，无法遍历或删除文件时返回错误。
#[tauri::command]
async fn clear_recovery_snapshot(app_handle: AppHandle) -> Result<(), String> {
    let directory = recovery_directory(&app_handle)?;
    if !directory.exists() {
        return Ok(());
    }
    for entry in fs::read_dir(&directory)
        .map_err(|error| format!("Failed to read recovery directory: {error}"))?
        .flatten()
    {
        let path = entry.path();
        if path.is_file() {
            fs::remove_file(&path)
                .map_err(|error| format!("Failed to remove {}: {error}", path.display()))?;
        }
    }
    Ok(())
}

/// 定位运行诊断日志目录。
fn diagnostic_directory(app_handle: &AppHandle) -> Result<PathBuf, String> {
    let directory = editor_data_dir(app_handle)
        .map(|path| path.join("diagnostics"))
        .map_err(|error| format!("Failed to resolve diagnostics directory: {error}"))?;
    migrate_legacy_diagnostic_logs(&directory);
    Ok(directory)
}

/// 品牌更名后的一次性迁移：把旧的 `mde-N.jsonl` 诊断日志改名成 `moki-N.jsonl`。
///
/// 只在新文件名还不存在时改名（幂等），而且只是改名、从不删除内容；
/// 任何失败都保持原样，下一次写诊断日志时会再试一次。
fn migrate_legacy_diagnostic_logs(directory: &Path) {
    if !directory.is_dir() {
        return;
    }
    for index in 0..DIAGNOSTIC_LOG_FILES {
        let legacy = directory.join(format!("mde-{index}.jsonl"));
        let current = directory.join(format!("moki-{index}.jsonl"));
        if current.exists() || !legacy.exists() {
            continue;
        }
        let _ = fs::rename(&legacy, &current);
    }
}

/// 轮转日志并控制留存数量。
fn rotate_diagnostic_logs(directory: &Path) -> Result<(), String> {
    let current = directory.join("moki-0.jsonl");
    if fs::metadata(&current).map(|meta| meta.len()).unwrap_or(0) < DIAGNOSTIC_LOG_LIMIT {
        return Ok(());
    }
    for index in (1..DIAGNOSTIC_LOG_FILES).rev() {
        let source = directory.join(format!("moki-{}.jsonl", index - 1));
        let target = directory.join(format!("moki-{index}.jsonl"));
        if target.exists() {
            let _ = fs::remove_file(&target);
        }
        if source.exists() {
            fs::rename(source, target).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// 将时间戳、类别和可选耗时追加到本地 JSONL 诊断日志，耗时以毫秒计。
/// 类别仅保留 ASCII 字母、数字、下划线和连字符，最多 64 个字符。写入前按大小轮转日志，最多保留 5 份。
#[tauri::command]
async fn record_diagnostic(
    app_handle: AppHandle,
    category: String,
    duration_ms: Option<u64>,
) -> Result<(), String> {
    let _guard = DIAGNOSTIC_LOG_LOCK.lock().unwrap();
    let directory = diagnostic_directory(&app_handle)?;
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    rotate_diagnostic_logs(&directory)?;
    let safe_category: String = category
        .chars()
        .filter(|value| value.is_ascii_alphanumeric() || matches!(value, '_' | '-'))
        .take(64)
        .collect();
    let entry = serde_json::json!({
        "timestamp": SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis(),
        "category": safe_category,
        "durationMs": duration_ms,
    });
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(directory.join("moki-0.jsonl"))
        .map_err(|error| error.to_string())?;
    writeln!(file, "{entry}").map_err(|error| error.to_string())?;
    Ok(())
}

/// 汇总可读的诊断日志、应用版本、平台和架构信息，原子写入指定的 JSON 文件。
/// 跳过不存在或不可读的单份日志，导出失败时返回错误，不清空已有日志。
#[tauri::command]
async fn export_diagnostics(app_handle: AppHandle, destination: String) -> Result<(), String> {
    let directory = diagnostic_directory(&app_handle)?;
    let mut logs = Vec::new();
    for index in 0..DIAGNOSTIC_LOG_FILES {
        let path = directory.join(format!("moki-{index}.jsonl"));
        if let Ok(content) = fs::read_to_string(path) {
            logs.push(content);
        }
    }
    let bundle = serde_json::json!({
        "schemaVersion": 1,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "architecture": std::env::consts::ARCH,
        "exportedAt": SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis(),
        "privacy": "No document content, tokens, or file paths are recorded.",
        "logs": logs,
    });
    atomic_write(
        Path::new(&destination),
        serde_json::to_string_pretty(&bundle).unwrap().as_bytes(),
    )
}

/// 查询路径是否存在。路径缺失或无法读取元数据时均返回 false，需区分失败原因时使用文件信息查询。
#[tauri::command]
async fn check_file_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// 读取单个文件或目录的名称、类型、大小及修改时间。时间同时以秒和毫秒表示，无法取得时填零。
/// 路径元数据不可读时返回错误。
#[tauri::command]
async fn get_file_info(path: String) -> Result<FileInfo, String> {
    let file_path = Path::new(&path);
    match fs::metadata(&path) {
        Ok(metadata) => {
            let file_name = file_path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            Ok(FileInfo {
                name: file_name,
                path: path.clone(),
                size: metadata.len(),
                is_file: metadata.is_file(),
                is_dir: metadata.is_dir(),
                modified: metadata
                    .modified()
                    .map(|time| {
                        time.duration_since(UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_secs()
                    })
                    .unwrap_or(0),
                modified_ms: metadata
                    .modified()
                    .map(|time| {
                        time.duration_since(UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_millis() as u64
                    })
                    .unwrap_or(0),
            })
        }
        Err(e) => Err(format!("Failed to get file info: {}", e)),
    }
}

/// 枚举目录的直接子项并返回文件信息，不递归或排序。路径无效或无法打开目录时返回错误，单项读取失败则跳过。
#[tauri::command]
async fn get_directory_contents(dir_path: String) -> Result<Vec<FileInfo>, String> {
    let path = Path::new(&dir_path);
    if !path.exists() {
        return Err("Directory does not exist".to_string());
    }
    if !path.is_dir() {
        return Err("Provided path is not a directory".to_string());
    }

    match fs::read_dir(path) {
        Ok(entries) => {
            let mut contents = Vec::new();
            for entry in entries.flatten() {
                if let Ok(metadata) = entry.metadata() {
                    let file_path = entry.path();
                    let file_name = entry.file_name().to_string_lossy().to_string();
                    contents.push(FileInfo {
                        name: file_name,
                        path: file_path.to_string_lossy().to_string(),
                        size: metadata.len(),
                        is_file: metadata.is_file(),
                        is_dir: metadata.is_dir(),
                        modified: metadata
                            .modified()
                            .map(|time| {
                                time.duration_since(UNIX_EPOCH)
                                    .unwrap_or_default()
                                    .as_secs()
                            })
                            .unwrap_or(0),
                        modified_ms: metadata
                            .modified()
                            .map(|time| {
                                time.duration_since(UNIX_EPOCH)
                                    .unwrap_or_default()
                                    .as_millis() as u64
                            })
                            .unwrap_or(0),
                    });
                }
            }
            Ok(contents)
        }
        Err(e) => Err(format!("Failed to read directory: {}", e)),
    }
}

/// 重命名或移动文件系统条目。操作前检查源路径存在且目标路径未占用，不自动创建目标父目录。
/// 成功时返回新路径和名称。路径无效、目标冲突及系统重命名失败均通过结果中的 success 和 message 报告。
#[tauri::command]
async fn rename_file(
    app: AppHandle,
    old_path: String,
    new_path: String,
) -> Result<FileOperationResult, String> {
    if old_path.is_empty() || new_path.is_empty() {
        return Ok(FileOperationResult {
            success: false,
            message: "No valid file path provided".to_string(),
            content: None,
            file_path: None,
            file_name: None,
            encoding: None,
            line_ending: None,
        });
    }

    let old_file_path = Path::new(&old_path);
    let new_file_path = Path::new(&new_path);

    if !old_file_path.exists() {
        return Ok(FileOperationResult {
            success: false,
            message: "Source file does not exist".to_string(),
            content: None,
            file_path: None,
            file_name: None,
            encoding: None,
            line_ending: None,
        });
    }

    if new_file_path.exists() {
        return Ok(FileOperationResult {
            success: false,
            message: "Target file already exists".to_string(),
            content: None,
            file_path: None,
            file_name: None,
            encoding: None,
            line_ending: None,
        });
    }

    match fs::rename(&old_path, &new_path) {
        Ok(_) => {
            if new_file_path.is_file() {
                history_move::follow(&app, Some(&old_path), &new_path);
            }
            let new_file_name = new_file_path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("unknown")
                .to_string();

            Ok(FileOperationResult {
                success: true,
                message: "File renamed successfully".to_string(),
                content: None,
                file_path: Some(new_path),
                file_name: Some(new_file_name),
                encoding: None,
                line_ending: None,
            })
        }
        Err(e) => Ok(FileOperationResult {
            success: false,
            message: format!("Failed to rename file: {}", e),
            content: None,
            file_path: None,
            file_name: None,
            encoding: None,
            line_ending: None,
        }),
    }
}

/// 删除文件或目录，并向桥接层返回标准化的操作结果。
#[cfg(target_os = "windows")]
fn move_path_to_recycle_bin(path: &str, is_dir: bool) -> Result<(), String> {
    let escaped = path.replace('\'', "''");
    let command = if is_dir {
        format!(
            "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('{escaped}', [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)"
        )
    } else {
        format!(
            "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('{escaped}', [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)"
        )
    };

    let output = process::hidden("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &command,
        ])
        .output()
        .map_err(|err| format!("Failed to launch recycle-bin command: {err}"))?;

    if output.status.success() {
        return Ok(());
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if stderr.is_empty() {
        Err("Failed to move path to recycle bin".to_string())
    } else {
        Err(stderr)
    }
}

/// 删除指定路径。Windows 请求移入回收站，其他平台直接删除文件或递归删除目录。
/// 路径不存在或删除失败时返回 success 为 false 的操作结果，调用方须检查该字段。
#[tauri::command]
async fn delete_file(path: String) -> Result<FileOperationResult, String> {
    let file_path = Path::new(&path);
    if !file_path.exists() {
        return Ok(FileOperationResult {
            success: false,
            message: "File does not exist".to_string(),
            content: None,
            file_path: None,
            file_name: None,
            encoding: None,
            line_ending: None,
        });
    }

    #[cfg(target_os = "windows")]
    let result = move_path_to_recycle_bin(&path, file_path.is_dir());

    #[cfg(not(target_os = "windows"))]
    let result = if file_path.is_dir() {
        fs::remove_dir_all(&path).map_err(|err| err.to_string())
    } else {
        fs::remove_file(&path).map_err(|err| err.to_string())
    };

    match result {
        Ok(_) => Ok(FileOperationResult {
            success: true,
            message: "Deleted successfully".to_string(),
            content: None,
            file_path: Some(path),
            file_name: None,
            encoding: None,
            line_ending: None,
        }),
        Err(e) => Ok(FileOperationResult {
            success: false,
            message: format!("Failed to delete: {}", e),
            content: None,
            file_path: None,
            file_name: None,
            encoding: None,
            line_ending: None,
        }),
    }
}

/// 检查文本文件头后监听父目录，兼容外部程序以临时文件替换原路径的保存方式。
/// 按目标文件筛选创建、修改、重命名和移除事件，通过 file-changed 通知前端。成功时替换同一路径的旧监听。
/// 文件检查、父目录解析或监听启动失败时返回错误。
#[tauri::command]
async fn start_file_watching(app_handle: AppHandle, file_path: String) -> Result<bool, String> {
    let path = Path::new(&file_path);
    text_file::check_head(path).map_err(|error| error.message)?;
    let parent = path
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let parent = fs::canonicalize(parent).map_err(|error| error.to_string())?;
    let watched_path = parent.join(path.file_name().ok_or("Cannot get file name")?);
    let app_handle_clone = app_handle.clone();
    let file_path_clone = file_path.clone();

    let mut watcher = match notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        if let Ok(event) = res {
            let rescan = event.need_rescan();
            let event_kind = match event.kind {
                EventKind::Modify(notify::event::ModifyKind::Name(_)) => "renamed",
                EventKind::Modify(_) | EventKind::Create(_) | EventKind::Any | EventKind::Other => {
                    "modified"
                }
                EventKind::Remove(_) => "removed",
                _ if rescan => "modified",
                _ => return,
            };
            let matches_path = event.paths.iter().any(|path| {
                path == &watched_path
                    || (cfg!(windows)
                        && path
                            .to_string_lossy()
                            .eq_ignore_ascii_case(&watched_path.to_string_lossy()))
            });
            if !rescan && !matches_path {
                return;
            }
            // 替换文件后时间戳可能不变。前端合并通知并比较正文，再决定重新加载还是提示冲突。
            let metadata = fs::metadata(&watched_path).ok();
            let modified_at = metadata
                .as_ref()
                .and_then(|value| value.modified().ok())
                .and_then(|value| value.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |value| value.as_millis() as u64);
            let change_event = FileChangeEvent {
                path: file_path_clone.clone(),
                kind: event_kind.to_string(),
                modified_at,
                size: metadata.as_ref().map_or(0, |value| value.len()),
            };
            let _ = app_handle_clone.emit("file-changed", &change_event);
        }
    }) {
        Ok(watcher) => watcher,
        Err(e) => return Err(format!("Failed to create file watcher: {}", e)),
    };

    if let Err(e) = watcher.watch(&parent, RecursiveMode::NonRecursive) {
        return Err(format!("Failed to start watching: {}", e));
    }

    {
        let mut state = FILE_WATCHER_STATE.lock().unwrap();
        state.watchers.insert(file_path.clone(), Box::new(watcher));
    }

    Ok(true)
}

/// 用启动监听时的文件路径移除对应监听器，返回是否实际移除。重复停止返回 false。
#[tauri::command]
async fn stop_file_watching(file_path: String) -> Result<bool, String> {
    let mut state = FILE_WATCHER_STATE.lock().unwrap();
    if state.watchers.remove(&file_path).is_some() {
        Ok(true)
    } else {
        Ok(false)
    }
}

/// 在系统文件管理器中显示已存在的路径。Windows 和 macOS 尝试选中文件，Linux 对文件打开其父目录。
/// 成功仅表示管理器已启动。路径不存在、平台不支持或进程启动失败时返回错误。
#[tauri::command]
async fn show_in_explorer(path: String) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        let _ = path;
        return Err("Opening the system file manager is not supported on Android".to_string());
    }

    #[cfg(not(target_os = "android"))]
    {
        let target_path = Path::new(&path);
        if !target_path.exists() {
            return Err("Path does not exist".to_string());
        }

        #[cfg(target_os = "windows")]
        {
            let args = if target_path.is_file() {
                vec!["/select,".to_string(), path]
            } else {
                vec![path]
            };
            match Command::new("explorer").args(&args).spawn() {
                Ok(_) => Ok("Opened in Explorer".to_string()),
                Err(e) => Err(format!("Failed to open Explorer: {}", e)),
            }
        }

        #[cfg(target_os = "macos")]
        {
            let args = if target_path.is_file() {
                vec!["-R".to_string(), path]
            } else {
                vec![path]
            };
            match Command::new("open").args(&args).spawn() {
                Ok(_) => Ok("Opened in Finder".to_string()),
                Err(e) => Err(format!("Failed to open Finder: {}", e)),
            }
        }

        #[cfg(target_os = "linux")]
        {
            match Command::new("xdg-open")
                .arg(if target_path.is_file() {
                    target_path
                        .parent()
                        .unwrap_or(target_path)
                        .to_str()
                        .unwrap_or(".")
                } else {
                    path.as_str()
                })
                .spawn()
            {
                Ok(_) => Ok("Opened file manager".to_string()),
                Err(e) => Err(format!("Failed to open file manager: {}", e)),
            }
        }

        #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
        {
            Err("Operation not supported on this platform".to_string())
        }
    }
}

/// 返回应用数据目录下的 Documents 路径，目录缺失时先创建。解析目录或创建失败时返回错误。
/// Android 上使用应用内部文件目录，无需通过系统文件选择器授权，卸载时会清除。桌面端使用应用专属数据目录。
#[tauri::command]
async fn get_app_documents_dir(app: AppHandle) -> Result<String, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?;
    let docs = app_data_dir.join("Documents");
    if !docs.exists() {
        fs::create_dir_all(&docs).map_err(|e| format!("Failed to create documents dir: {}", e))?;
    }
    Ok(docs.to_string_lossy().to_string())
}

/// 判断路径是否使用了 CLI 交接流程所接受的 Markdown 扩展名之一。
fn is_markdown_file_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.to_ascii_lowercase())
            .as_deref(),
        Some("md" | "markdown" | "mdown" | "mdwn" | "mkd" | "mkdn")
    )
}

/// 从一组进程参数中提取可打开的 Markdown 文件路径。
///
/// 统一处理相对路径解析、非文件参数过滤与去重，供首启命令行解析、
/// 单实例转发与 macOS 打开事件三处共用。
fn collect_markdown_paths<I, S>(args: I, base_dir: Option<&Path>) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut seen = HashSet::new();
    let mut files = Vec::new();

    for raw in args {
        let arg = raw.as_ref();
        if arg.is_empty() || arg == "--" || arg.starts_with('-') {
            continue;
        }

        let path = Path::new(arg);
        let resolved = if path.is_absolute() {
            path.to_path_buf()
        } else if let Some(dir) = base_dir {
            dir.join(path)
        } else {
            path.to_path_buf()
        };

        if resolved.is_file() && is_markdown_file_path(&resolved) {
            let normalized = resolved.to_string_lossy().to_string();
            if seen.insert(normalized.clone()) {
                files.push(normalized);
            }
        }
    }

    files
}

/// 提取启动时应打开的文档路径。
fn launch_markdown_paths() -> Vec<String> {
    let current_dir = std::env::current_dir().ok();
    collect_markdown_paths(std::env::args().skip(1), current_dir.as_deref())
}

/// 将主窗口带回前台并聚焦，用于关联文件打开与单实例转发场景。
fn focus_main_window(app: &AppHandle) {
    if startup::is_starting(app) {
        return;
    }
    #[cfg(not(target_os = "android"))]
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// 按进程参数顺序收集已存在的 Markdown 文件，基于启动工作目录解析相对路径，跳过选项和重复路径。
#[tauri::command]
async fn get_cli_args() -> Result<Vec<String>, String> {
    Ok(launch_markdown_paths())
}

/// 显示桌面主窗口，解除最小化并请求焦点。启动阶段保留首帧显示流程，Android 端无需操作。
/// 主窗口不存在或窗口操作失败时返回错误。
#[tauri::command]
async fn show_main_window(app: AppHandle) -> Result<(), String> {
    #[cfg(not(target_os = "android"))]
    {
        if startup::is_starting(&app) {
            return Ok(());
        }
        match app.get_webview_window("main") {
            Some(window) => {
                window
                    .show()
                    .map_err(|e| format!("Failed to show window: {}", e))?;
                window.unminimize().map_err(|error| error.to_string())?;
                #[cfg(not(target_os = "android"))]
                window.set_focus().map_err(|error| error.to_string())?;
                Ok(())
            }
            None => Err("Main window not found".to_string()),
        }
    }
    #[cfg(target_os = "android")]
    {
        let _ = app;
        Ok(())
    }
}

/// 将外部链接交给系统默认应用处理。仅接受小写的 http、https 或 mailto 协议前缀，拒绝包含空字符的地址。
/// 协议不受支持或系统打开失败时返回错误。
#[tauri::command]
async fn open_external(url: String) -> Result<(), String> {
    let allowed =
        url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:");
    if !allowed || url.contains('\0') {
        return Err("Only http(s) and mailto URLs are allowed".to_string());
    }
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || windows_external::open(&url))
        .await
        .map_err(|error| error.to_string())?;
    #[cfg(not(windows))]
    open::that(url).map_err(|e| format!("Failed to open URL: {}", e))
}

/// 品牌更名前的 bundle identifier，用来定位旧的应用数据目录。
///
/// 旧目录只是从 `app_data_dir()` 的父目录推导出来的“迁移来源”，
/// 新目录本身的解析方式保持不变。
const LEGACY_APP_DATA_DIR_NAME: &str = "com.mde.app";

/// 把旧目录下的子目录复制到新数据目录（只复制、不删除、不覆盖）。
///
/// 幂等性由调用方保证：只有“新目录里还没有这个子目录”时才会走到这里，
/// 复制完成后新目录已经存在该子目录，后续启动自动跳过。
fn copy_data_directory(source: &Path, target: &Path) -> Result<(), String> {
    fs::create_dir_all(target).map_err(|error| error.to_string())?;
    for entry in fs::read_dir(source)
        .map_err(|error| error.to_string())?
        .flatten()
    {
        let from = entry.path();
        let to = target.join(entry.file_name());
        if from.is_dir() {
            copy_data_directory(&from, &to)?;
        } else if !to.exists() {
            fs::copy(&from, &to).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// 迁移 `app_data_dir()` 下的单个子目录；新旧目录都满足条件时才复制。
fn migrate_data_directory(legacy: &Path, current: &Path, name: &str) {
    let source = legacy.join(name);
    let target = current.join(name);
    // 新目录已有同名内容，或旧目录里本来就没有：什么都不做。
    if target.exists() || !source.is_dir() {
        return;
    }
    if let Err(error) = copy_data_directory(&source, &target) {
        log::warn!("[migration] failed to copy legacy {name} directory: {error}");
    }
}

/// 品牌更名（bundle identifier：`com.mde.app` → `com.mokidown.app`）后的一次性数据迁移。
///
/// Tauri 的 `app_data_dir()` 由 bundle identifier 推导，标识符一改，应用就会看向新目录；
/// 旧目录里的本地历史快照（`history/`）、崩溃恢复草稿（`recovery/`）与默认文档目录
/// （`Documents/`）必须复制过来，否则用户会以为数据丢了。
///
/// 幂等性：复制前逐个检查“新目录是否已有该子目录”，只要已有就跳过；
/// 整个流程只读旧目录，从不删除或覆盖任何数据。任何失败都只打印日志，不阻塞启动。
fn migrate_legacy_app_data(app: &AppHandle) {
    let Ok(current) = app.path().app_data_dir() else {
        return;
    };
    let Some(parent) = current.parent() else {
        return;
    };
    let legacy = parent.join(LEGACY_APP_DATA_DIR_NAME);
    if legacy == current || !legacy.is_dir() {
        return;
    }
    // 历史快照与恢复草稿体量很小，同步复制，保证前端首帧就能读到。
    migrate_data_directory(&legacy, &current, "history");
    migrate_data_directory(&legacy, &current, "recovery");
    // 默认文档目录可能装着用户自己的笔记，体积不可控：放到后台线程复制，
    // 不占用启动路径。
    std::thread::spawn(move || migrate_data_directory(&legacy, &current, "Documents"));
}

/// 与 bundle identifier 对应的 WebView 用户数据目录名（Tauri 在 Windows/Linux 上
/// 用 identifier 推导 `<LocalData>/<identifier>`）。
const CURRENT_APP_DATA_DIR_NAME: &str = "com.mokidown.app";

/// 平台上的 `LocalData` 基准目录，取值来源与 tauri 的 `BaseDirectory::LocalData` 一致：
/// Windows 是 `%LOCALAPPDATA%`，Linux 是 `$XDG_DATA_HOME` 或 `~/.local/share`。
fn local_data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share"))
            })
    }
}

/// 品牌更名（identifier：`com.mde.app` → `com.mokidown.app`）后的 WebView 配置迁移。
///
/// WebView 用户数据目录里放着 localStorage 与 IndexedDB，也就是用户的设置、主题、
/// 最近文件、工作区、背景图与设备标识。目录会随 identifier 一起改名，新目录初始为空，
/// 所以要把旧目录整体搬过来，否则老用户升级后等同于全新安装。
///
/// 调用点必须在创建任何窗口之前——窗口一旦建立，WebView 就会占用新目录，
/// 放在 `setup` 钩子里已经太晚（tauri 会先按配置建窗口，再执行 setup）。
fn migrate_legacy_webview_profile() {
    let Some(local_data) = local_data_dir() else {
        return;
    };
    let legacy = local_data.join(LEGACY_APP_DATA_DIR_NAME);
    let current = local_data.join(CURRENT_APP_DATA_DIR_NAME);
    if !legacy.is_dir() || current.exists() {
        return;
    }
    // 先复制到临时目录再改名：中途失败或进程被杀都不会留下半成品新目录，
    // 而"新目录不存在"就是下次启动重新尝试的条件，因此天然幂等。
    let staging = local_data.join(format!("{CURRENT_APP_DATA_DIR_NAME}.migrating"));
    let _ = fs::remove_dir_all(&staging);
    let migrated = copy_data_directory(&legacy, &staging)
        .and_then(|_| fs::rename(&staging, &current).map_err(|error| error.to_string()));
    match migrated {
        Ok(()) => eprintln!("[mokidown] 已迁移旧 WebView 配置目录: {current:?}"),
        Err(error) => {
            let _ = fs::remove_dir_all(&staging);
            // 迁移失败不阻塞启动：最坏结果是用户看到一次性的默认设置。
            log::warn!("[mokidown] 旧 WebView 配置目录迁移跳过: {error}");
        }
    }
}

/// 定位开发环境缓存目录。
#[cfg(all(windows, debug_assertions))]
fn development_cache_dir() -> PathBuf {
    // 桌面测试的编辑器和预览需要独立的 WebView2 配置。全局指定 WEBVIEW2_USER_DATA_FOLDER 会强制两者共享目录。
    if let Some(path) = std::env::var_os("MOKIDOWN_DEV_CACHE_DIR")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
    {
        return path;
    }
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("Tauri source directory has a parent")
        .join(".cache")
}

/// 仅供 Windows 调试构建使用。创建并返回隔离开发数据目录中的插件存储路径，目录解析或创建失败时返回错误。
#[cfg(all(windows, debug_assertions))]
#[tauri::command]
fn development_extension_dir(app: AppHandle) -> Result<PathBuf, String> {
    let directory = editor_data_dir(&app)
        .map_err(|error| error.to_string())?
        .join("extension-storage");
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// 桌面端与移动端共用的 Tauri 入口。初始化运行日志、原生插件和窗口，注册前端命令并进入事件循环。
/// 主窗口销毁时回收预览服务、终端、脚本和语言服务，通知在途插件安装任务取消。
pub fn run() {
    runtime_logs::init();
    // 必须在创建任何窗口之前执行，见 migrate_legacy_webview_profile 的说明。
    if !cfg!(all(windows, debug_assertions)) {
        migrate_legacy_webview_profile();
    }

    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(windows)]
    let startup_windows = context
        .config_mut()
        .app
        .windows
        .iter_mut()
        .filter(|window| window.create && window.label == "main")
        .map(|window| {
            let config = window.clone();
            window.create = false;
            config
        })
        .collect::<Vec<_>>();

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .enable_macos_default_menu(false)
        .plugin(webview_defaults::plugin())
        .manage(startup::StartupState::new(
            !launch_markdown_paths().is_empty(),
        ))
        .manage(reader::ReaderState::default())
        .manage(color_picker::ColorPickerState::default())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_process::init())
        .plugin({
            let mut updater = tauri_plugin_updater::Builder::new();
            #[cfg(windows)]
            if let Ok(executable) = std::env::current_exe() {
                if let Some(directory) = executable.parent() {
                    use base64::Engine;
                    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
                        .encode(directory.to_string_lossy().as_bytes());
                    updater = updater.installer_arg(format!("/MOKI_DIRECTORY={encoded}"));
                }
            }
            updater.build()
        });

    // 在编辑器首次显示前配置原生窗口边框。
    builder = builder.setup(move |app| {
        #[cfg(windows)]
        for config in &startup_windows {
            let window = tauri::WebviewWindowBuilder::from_config(app, config)
                .and_then(|builder| webview_defaults::app_window(builder).build());
            if let Err(error) = window {
                #[cfg(not(debug_assertions))]
                {
                    startup::show_startup_error(&error);
                    app.handle().exit(1);
                    return Ok(());
                }
                #[cfg(debug_assertions)]
                return Err(error.into());
            }
        }
        // 品牌更名导致 app_data_dir() 指向新目录：先把旧目录里的本地历史与草稿搬过来。
        if !cfg!(all(windows, debug_assertions)) {
            migrate_legacy_app_data(app.handle());
        }
        let main_window = app.get_webview_window("main");
        #[cfg(windows)]
        if let Some(window) = main_window.as_ref() {
            window_frame::configure(window, true);
            webview_defaults::prepare_editor_resize(window);
        }
        // 桌面编辑器初始隐藏，无论前端是否启用启动画面，都由首帧就绪流程控制显示时机。
        startup::install_watchdog(app.handle());
        let _ = &main_window;
        Ok(())
    });

    // 桌面端单实例：应用已运行时再次双击关联文件，第二进程会把参数转发给
    // 首实例，由首实例在现有窗口打开标签并聚焦，而不是另开一个新窗口。
    //
    // 注意：首实例启动时该回调也会以初始参数触发一次，此时前端事件监听尚未
    // 就绪，emit 会被丢弃；首启文件由前端 get_cli_args 兜底，这里只负责转发
    // 与聚焦，因此丢一次事件不影响首启行为。
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let paths = collect_markdown_paths(&argv, Some(Path::new(&cwd)));
            if !paths.is_empty() {
                reader::route_associated_paths(app, paths);
            } else {
                focus_main_window(app);
            }
        }));
    }

    let builder = builder
        .on_window_event(|window, event| {
            #[cfg(windows)]
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::Moved(_) => native_web_preview::moved(),
                    tauri::WindowEvent::Resized(size) => native_web_preview::resized(*size),
                    _ => {}
                }
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                resource_watch::forget_window(window.label());
                reader::forget_window(window.app_handle(), window.label());
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                #[cfg(windows)]
                native_web_preview::stop_all();
                html_preview::stop_all();
                #[cfg(desktop)]
                terminal::stop_all();
                script_runner::stop_all();
                lsp::stop_all();
                language_plugins::cancel_all();
            }
        })
        // 注册通过 `invoke` 暴露给前端的 Rust <-> WebView 桥接接口。
        .invoke_handler(tauri::generate_handler![
            #[cfg(desktop)]
            workspace_git::git_workspace_available,
            #[cfg(desktop)]
            workspace_git::git_workspace_status,
            #[cfg(desktop)]
            workspace_git::git_workspace_diff,
            #[cfg(desktop)]
            workspace_git::git_image_blob,
            #[cfg(desktop)]
            workspace_git::git_reference_text,
            #[cfg(desktop)]
            workspace_git::git_workspace_read_worktree,
            #[cfg(desktop)]
            workspace_git::git_workspace_apply,
            #[cfg(desktop)]
            workspace_git::git_workspace_switch,
            #[cfg(desktop)]
            workspace_git::git_compare_branches,
            #[cfg(desktop)]
            workspace_git::git_compare_revisions,
            #[cfg(desktop)]
            workspace_git::git_file_history,
            runtime_logs::read_runtime_logs,
            runtime_logs::shared_runtime_logs,
            runtime_logs::record_runtime_log,
            runtime_logs::clear_runtime_logs,
            read_file_content,
            open_settings_document,
            read_file_head,
            check_file_text_head,
            menu_clipboard::read_clipboard_for_paste,
            #[cfg(windows)]
            menu_clipboard::write_clipboard_paths,
            #[cfg(windows)]
            menu_clipboard::write_clipboard_image,
            read_binary_file,
            download_clipboard_image,
            write_binary_file,
            upload_image,
            write_file_content,
            save_file,
            write_recovery_snapshot,
            read_recovery_snapshot,
            clear_recovery_snapshot,
            inline_ai::inline_ai_complete,
            inline_ai::inline_ai_cancel,
            inline_ai::inline_ai_key,
            extensions::extension_set_credential,
            extensions::extension_http_request,
            extensions::extension_cancel_request,
            extensions::extension_workspace,
            extensions::extension_delete_credential,
            record_diagnostic,
            export_diagnostics,
            check_file_exists,
            get_file_info,
            get_directory_contents,
            #[cfg(windows)]
            windows_picker::picker_locations,
            #[cfg(windows)]
            windows_picker::list::picker_list,
            #[cfg(windows)]
            windows_picker::list::picker_stop_search,
            #[cfg(windows)]
            windows_picker::shell::picker_shell,
            #[cfg(windows)]
            windows_picker::shell::picker_quick_access,
            #[cfg(windows)]
            windows_picker::thumbnail::picker_thumbnail,
            #[cfg(windows)]
            windows_picker::shell::picker_shortcut,
            #[cfg(windows)]
            windows_picker::picker_create_folder,
            #[cfg(windows)]
            windows_picker::picker_accept,
            directory_index::open_directory_index,
            directory_index::read_directory_page,
            directory_index::locate_directory_entry,
            directory_index::close_directory_index,
            rename_file,
            file_drop::transfer_dropped_entry,
            delete_file,
            resource_watch::watch_resource_directory,
            start_file_watching,
            stop_file_watching,
            search::search_files,
            search::cancel_search,
            show_in_explorer,
            show_main_window,
            startup::main_window_ready,
            #[cfg(windows)]
            startup::sync_editor_background,
            startup::request_startup_splash,
            startup::splash_ready,
            startup::startup_after_update,
            reader::set_associated_open_mode,
            reader::reader_bootstrap,
            reader::open_reader_window,
            reader::begin_reader_tab_detach_watch,
            reader::prepare_drag_preview,
            reader::cancel_reader_tab_detach_watch,
            reader::drag_preview_bootstrap,
            reader::drag_preview_ready,
            reader::close_drag_preview,
            reader::reader_ready,
            reader::reader_current_document,
            reader::reader_replace_document,
            reader::reader_present,
            reader::reader_return_to_editor,
            reader::reader_editor_handover,
            hotkeys::check_hotkey_available,
            get_app_documents_dir,
            #[cfg(all(windows, debug_assertions))]
            development_extension_dir,
            get_cli_args,
            open_external,
            history_list,
            history_read,
            history_capture,
            history_clear,
            start_directory_watching,
            stop_directory_watching,
            script_runner::start_script,
            script_runner::stop_script,
            script_runner::write_script_input,
            html_preview::html_preview_update,
            html_preview::html_preview_close,
            #[cfg(windows)]
            native_web_preview::native_web_preview_open,
            #[cfg(windows)]
            native_web_preview::native_web_preview_navigate,
            #[cfg(windows)]
            native_web_preview::native_web_preview_layout,
            #[cfg(windows)]
            native_web_preview::native_web_preview_hide,
            #[cfg(windows)]
            native_web_preview::native_web_preview_wallpaper,
            #[cfg(windows)]
            native_web_preview::native_web_preview_close,
            #[cfg(desktop)]
            terminal::terminal_start,
            #[cfg(desktop)]
            terminal::terminal_write,
            #[cfg(desktop)]
            terminal::terminal_resize,
            #[cfg(desktop)]
            terminal::terminal_close,
            lsp::start_lsp,
            lsp::send_lsp,
            lsp::lsp_definition_source,
            lsp::lsp_index_markdown_links,
            lsp::stop_lsp,
            language_plugins::list_language_plugins,
            language_plugins::fetch_language_catalog,
            language_plugins::install_language_plugin,
            language_plugins::cancel_language_plugin_install,
            language_plugins::set_language_plugin_enabled,
            language_plugins::uninstall_language_plugin,
            color_picker::start_color_pick,
            color_picker::stop_color_pick,
        ]);

    let app = match builder.build(context) {
        Ok(app) => app,
        Err(error) => {
            #[cfg(all(windows, not(debug_assertions)))]
            {
                startup::show_startup_error(&error);
                std::process::exit(1);
            }
            #[cfg(not(all(windows, not(debug_assertions))))]
            panic!("error while building tauri application: {error}");
        }
    };

    app.run(|_app_handle, _event| {
        // macOS 的“打开方式”不经过命令行参数，而是由系统通过 odoc 事件
        // 投递文件 URL；这里统一转成 open-paths 事件交给前端处理。
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            let paths: Vec<String> = urls
                .into_iter()
                .filter_map(|url| url.to_file_path().ok())
                .map(|path| path.to_string_lossy().into_owned())
                .filter(|raw| {
                    let path = Path::new(raw);
                    path.is_file() && is_markdown_file_path(path)
                })
                .collect();
            if !paths.is_empty() {
                startup::suppress_startup_animation(_app_handle);
                reader::route_associated_paths(_app_handle, paths);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 在新版第一个草稿落盘后制造第二项校验失败，检查旧清单和旧正文仍能一起读回。
    #[test]
    fn recovery_keeps_previous_version_until_manifest_commit() {
        let root = tempfile::tempdir().unwrap();
        let mut snapshot: RecoverySnapshotInput = serde_json::from_value(serde_json::json!({
            "schemaVersion": 1, "updatedAt": 1, "activeTabId": "draft",
            "tabs": [{
                "recoveryId": "draft", "tabId": "draft", "name": "note.md", "path": "",
                "encoding": "UTF-8", "lineEnding": "LF", "modified": true,
                "lastSavedHash": "", "recoveryHash": "", "content": "first"
            }]
        }))
        .unwrap();
        assert!(!snapshot.tabs[0].auto_save);
        write_recovery_snapshot_in(root.path(), snapshot.clone()).unwrap();

        let mut invalid = snapshot.tabs[0].clone();
        invalid.recovery_id = "other".into();
        invalid.recovery_hash = "invalid".into();
        snapshot.tabs[0].content = "second".into();
        snapshot.tabs[0].auto_save = true;
        snapshot.tabs.push(invalid);
        assert!(write_recovery_snapshot_in(root.path(), snapshot.clone()).is_err());
        let old = read_recovery_snapshot_in(root.path()).unwrap().unwrap();
        assert_eq!(old.tabs[0].content, "first");
        assert!(!old.tabs[0].meta.auto_save);

        snapshot.tabs.pop();
        write_recovery_snapshot_in(root.path(), snapshot).unwrap();
        let current = read_recovery_snapshot_in(root.path()).unwrap().unwrap();
        assert_eq!(current.tabs[0].content, "second");
        assert!(current.tabs[0].meta.auto_save);
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
    }

    /// 验证受限文件即使强制保存也不写历史。
    #[test]
    fn blocked_files_never_create_or_update_history_even_for_forced_captures() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("file.md");
        let history = root.path().join("history");
        fs::write(&source, b"binary\0payload").unwrap();
        assert!(
            !capture_file_history_in(&source, &history, "old editor text", true, None).unwrap()
        );
        assert!(!history.exists());
        fs::write(&source, "valid text").unwrap();
        assert!(capture_file_history_in(&source, &history, "valid text", true, None).unwrap());
        let entries = list_history_timestamps(&history).unwrap();
        fs::write(&source, b"binary\0payload").unwrap();
        assert!(!capture_file_history_in(
            &source,
            &history,
            "unsaved edits",
            true,
            Some(entries[0])
        )
        .unwrap());
        assert_eq!(list_history_timestamps(&history).unwrap(), entries);
        assert_eq!(
            fs::read_to_string(history.join(entries[0].to_string())).unwrap(),
            "valid text"
        );
    }

    /// 验证文本编码保留和二进制读取拦截。
    #[test]
    fn editor_commands_preserve_text_encoding_and_reject_binary_reads() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("text.txt").to_string_lossy().to_string();
        for (encoding, prefix) in [
            ("UTF-8-BOM", text_file::UTF8_BOM),
            ("UTF-16LE", &[0xff, 0xfe][..]),
            ("UTF-16BE", &[0xfe, 0xff][..]),
        ] {
            let saved = tauri::async_runtime::block_on(save_file(
                path.clone(),
                "中文 😀\r\n".into(),
                Some(encoding.into()),
            ))
            .unwrap();
            assert!(saved.success, "{encoding}: {}", saved.message);
            assert_eq!(saved.encoding.as_deref(), Some(encoding));
            assert!(fs::read(&path).unwrap().starts_with(prefix));
            let read = tauri::async_runtime::block_on(read_file_content(path.clone())).unwrap();
            assert_eq!(read.content.as_deref(), Some("中文 😀\r\n"));
            assert_eq!(read.encoding.as_deref(), Some(encoding));
            let saved_again = tauri::async_runtime::block_on(save_file(
                path.clone(),
                "中文 😀\r\n新增内容\r\n".into(),
                read.encoding,
            ))
            .unwrap();
            assert!(saved_again.success, "{encoding}: {}", saved_again.message);
            assert!(fs::read(&path).unwrap().starts_with(prefix));
        }
        fs::write(&path, b"\xef\xbb\xbftext\0binary").unwrap();
        assert_eq!(
            tauri::async_runtime::block_on(read_file_content(path))
                .unwrap_err()
                .kind,
            "binary"
        );
    }

    /// 验证打开文件时可强制记录相同内容。
    #[test]
    fn history_open_forces_a_version_even_when_content_is_unchanged() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        assert!(capture_history_in(dir, "", true).unwrap());
        assert!(capture_history_in(dir, "", true).unwrap());
        assert_eq!(list_history_timestamps(dir).unwrap().len(), 2);
        assert!(!capture_history_in(dir, "", false).unwrap());
        assert_eq!(list_history_timestamps(dir).unwrap().len(), 2);
    }

    /// 验证强制快照保留原文并使用独立时间戳。
    #[test]
    fn history_force_preserves_prior_content_and_uses_a_unique_timestamp() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        // 将上一条记录的时间戳设在未来，稳定触发同一毫秒内多次保存时的冲突处理。
        let prior = u64::MAX / 2;
        fs::write(dir.join(prior.to_string()), "a b").unwrap();
        assert!(capture_history_in(dir, "a  b\n", true).unwrap());
        assert_eq!(
            fs::read_to_string(dir.join(prior.to_string())).unwrap(),
            "a b"
        );
        assert_eq!(
            fs::read_to_string(dir.join((prior + 1).to_string())).unwrap(),
            "a  b\n"
        );
        assert!(!capture_history_in(dir, "a  b\n\n", false).unwrap());
        assert_eq!(list_history_timestamps(dir).unwrap().len(), 2);
        assert!(capture_history_in(dir, "a c", false).unwrap());
        assert_eq!(list_history_timestamps(dir).unwrap().len(), 3);
    }

    /// 验证强制保存仍遵守历史数量限制。
    #[test]
    fn history_forced_versions_still_obey_the_retention_limit() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        for timestamp in 1..=HISTORY_MAX_SNAPSHOTS {
            fs::write(dir.join(timestamp.to_string()), "same").unwrap();
        }
        fs::write(dir.join("1.meta.json"), br#"{"restored_from":0}"#).unwrap();
        assert!(capture_history_in(dir, "same", true).unwrap());
        assert_eq!(
            list_history_timestamps(dir).unwrap().len(),
            HISTORY_MAX_SNAPSHOTS
        );
        assert!(!dir.join("1").exists());
        assert!(!dir.join("1.meta.json").exists());
        assert!(dir.join("2").exists());
    }

    /// 验证回滚标记在重载后仍存在。
    #[test]
    fn history_rollback_is_forced_and_its_marker_survives_reloading() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        assert!(capture_history_in(dir, "original", true).unwrap());
        let source = list_history_entries(dir).unwrap()[0].timestamp;
        assert!(capture_history_with_source(dir, "original", false, Some(source)).unwrap());
        assert!(capture_history_with_source(dir, "original\n\n", false, Some(source)).unwrap());
        assert!(!capture_history_in(dir, "original", false).unwrap());
        let entries = list_history_entries(dir).unwrap();
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].restored_from, Some(source));
        assert_eq!(entries[1].restored_from, Some(source));
        assert_eq!(entries[2].restored_from, None);
        assert_eq!(
            fs::read_to_string(dir.join(entries[0].timestamp.to_string())).unwrap(),
            "original\n\n"
        );
        let serialized = serde_json::to_value(&entries).unwrap();
        assert_eq!(serialized[0]["restoredFrom"], source);
        assert!(serialized[2].get("restoredFrom").is_none());
    }

    /// 验证仅增删空行不会改写历史。
    #[test]
    fn history_blank_line_changes_do_not_add_or_rewrite_a_version() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        let original = "first\nsecond\n";
        assert!(capture_history_in(dir, original, true).unwrap());
        let timestamps = list_history_timestamps(dir).unwrap();
        for content in [
            "first\n\nsecond\n",
            "\nfirst\n \t\nsecond\n\n",
            "first\nsecond",
        ] {
            assert!(!capture_history_in(dir, content, false).unwrap());
            assert_eq!(list_history_timestamps(dir).unwrap(), timestamps);
            assert_eq!(
                fs::read_to_string(dir.join(timestamps[0].to_string())).unwrap(),
                original
            );
        }
        // 实际文字变化仍记录，即使同时存在空行差异。
        assert!(capture_history_in(dir, "first\n\nchanged\n", false).unwrap());
        assert_eq!(list_history_timestamps(dir).unwrap().len(), 2);
        // 新打开文件的起始记录仍然强制保留。
        assert!(capture_history_in(dir, "first\nchanged\n", true).unwrap());
        assert_eq!(list_history_timestamps(dir).unwrap().len(), 3);
    }

    /// 验证迁移设置时不覆盖本地修改。
    #[test]
    fn settings_documents_migrate_into_local_storage_without_overwriting_edits() {
        let temp = tempfile::tempdir().unwrap();
        let old = temp.path().join("roaming");
        let local = temp.path().join("local");
        fs::create_dir_all(&old).unwrap();
        let filename = "language-plugins.jsonc";
        let original = "{\n  // existing manifest\n  \"manifests\": []\n}\n";
        fs::write(old.join(filename), original).unwrap();

        let migrated =
            load_or_create_settings_document(&local, std::slice::from_ref(&old), filename, "{}")
                .unwrap();
        assert_eq!(migrated.path, local.join(filename));
        assert_eq!(migrated.content, original);
        atomic_write(&migrated.path, b"{\"manifests\": []}").unwrap();
        let reopened =
            load_or_create_settings_document(&local, std::slice::from_ref(&old), filename, "{}")
                .unwrap();
        assert_eq!(reopened.content, "{\"manifests\": []}");
        assert_eq!(fs::read_to_string(old.join(filename)).unwrap(), original);
        let fresh =
            load_or_create_settings_document(&local, &[old], "service-plugin-sources.jsonc", "{}")
                .unwrap();
        assert_eq!(fresh.content, "{}");
    }

    /// 验证无效图片写入保留原件且有效字节可替换。
    #[test]
    fn image_overwrite_keeps_original_on_invalid_input_and_replaces_binary_bytes() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("原图.png");
        fs::write(&target, b"original").unwrap();
        let path = target.to_string_lossy().into_owned();
        let write =
            |content| tauri::async_runtime::block_on(write_binary_file(path.clone(), content));
        assert!(write("invalid!".into()).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"original");
        let image = b"\x89PNG\r\n\x1a\n\x00\xff";
        write(general_purpose::STANDARD.encode(image)).unwrap();
        assert_eq!(fs::read(&target).unwrap(), image);
    }

    /// 验证原子替换后文件完整。
    #[test]
    fn atomic_write_replaces_complete_file() {
        let root = std::env::temp_dir().join(format!(
            "moki-atomic-write-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&root).unwrap();
        let target = root.join("document.md");
        fs::write(&target, b"original").unwrap();
        atomic_write(&target, b"replacement").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"replacement");
        fs::remove_dir_all(root).unwrap();
    }

    /// 验证换行风格识别稳定。
    #[test]
    fn line_ending_detection_is_stable() {
        assert_eq!(detect_line_ending("a\r\nb\r\n"), "CRLF");
        assert_eq!(detect_line_ending("a\nb\n"), "LF");
    }

    /// 验证启动路径过滤、解析与去重。
    #[test]
    fn collect_markdown_paths_filters_resolves_and_dedupes() {
        let root = std::env::temp_dir().join(format!("moki-cli-args-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let md = root.join("note.md");
        let txt = root.join("plain.txt");
        fs::write(&md, b"hi").unwrap();
        fs::write(&txt, b"hi").unwrap();

        let md_raw = md.to_string_lossy().to_string();
        let args = vec![
            "--flag".to_string(),
            md_raw.clone(),
            md_raw.clone(),
            txt.to_string_lossy().to_string(),
            "missing.md".to_string(),
        ];
        // 非路径参数、重复项与非 Markdown 文件都被过滤；不存在的文件也被忽略。
        let paths = collect_markdown_paths(&args, None);
        assert_eq!(paths, vec![md_raw.clone()]);

        // 相对路径基于 base_dir 解析。
        let relative = collect_markdown_paths(&["note.md".to_string()], Some(&root));
        assert_eq!(relative, vec![md_raw]);

        fs::remove_dir_all(root).unwrap();
    }

    /// 验证忽略仅包含空行的变化。
    #[test]
    fn only_blank_line_changes_are_treated_as_unchanged() {
        assert!(same_ignoring_blank_lines("a\nb", "a\n\nb"));
        assert!(!same_ignoring_blank_lines("a\nb", "\n\ta\nb"));
        assert!(same_ignoring_blank_lines("a\nb", "a\n \t\nb"));
        assert!(same_ignoring_blank_lines("a\nb\n", "a\nb"));
        assert!(same_ignoring_blank_lines("a\r\nb", "a\nb"));
        assert!(same_ignoring_blank_lines("", "\n \t\n"));
        assert!(!same_ignoring_blank_lines("a\nb", "a\nc"));
        assert!(!same_ignoring_blank_lines("a\nb", "a\nb\nc"));
        assert!(!same_ignoring_blank_lines("a b", "a    b"));
        assert!(!same_ignoring_blank_lines("  a\n    b", "a\nb"));
        assert!(!same_ignoring_blank_lines("a b", "a\nb"));
    }
}
