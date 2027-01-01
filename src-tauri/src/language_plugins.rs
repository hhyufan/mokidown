//! 按清单管理语言服务插件，安装包存放在 MokiDown 应用数据目录中。
mod sources;

use crate::{
    atomic_write,
    script_runner::{command, ProcessTree},
};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, Weak,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};

/// 语言插件声明，包含语言和扩展名映射、运行要求、默认参数及安装方式。
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub publisher: String,
    pub version: String,
    pub description: String,
    #[serde(default)]
    pub description_zh: String,
    pub languages: Vec<String>,
    #[serde(default)]
    pub extensions: HashMap<String, String>,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub homepage: String,
    #[serde(default)]
    pub requirements: String,
    #[serde(default)]
    pub requirements_zh: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub configuration: Value,
    pub install: InstallRecipe,
}
/// 获取语言服务程序的配置，按安装类型选择包、下载地址或平台发布资产。
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallRecipe {
    pub kind: String,
    #[serde(default)]
    pub packages: Vec<String>,
    #[serde(default)]
    pub executable: String,
    #[serde(default)]
    pub repository: String,
    #[serde(default)]
    pub asset: String,
    #[serde(default)]
    pub assets: HashMap<String, String>,
    #[serde(default)]
    pub format: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub sha256: String,
    /// 可选的 GitHub 加速前缀（例如 https://ghfast.top/）。
    ///
    /// 国内直连 releases 会重定向到时常不可达的 CDN 主机，这里允许用户自备镜像。
    /// 约定为"前缀 + 完整原始 URL"（各家加速服务都是这个形式）。留空使用内置回退链；
    /// 最终 URL 仍会经过 https 校验，所以 http 前缀会被拒绝。
    #[serde(default)]
    pub accelerator: String,
}
/// 本地安装记录，保存清单、启用状态和实际安装的版本、命令及参数。
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPlugin {
    pub manifest: PluginManifest,
    pub enabled: bool,
    pub installed_version: String,
    pub command: String,
    pub args: Vec<String>,
}
static JOBS: Lazy<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));
static LIFECYCLES: Lazy<Mutex<HashMap<String, Weak<Mutex<()>>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// 按插件标识取得共享的生命周期锁，标识无效时返回错误。调用方负责加锁。
/// 启动时须覆盖从解析安装记录到登记进程的全过程，停用或卸载时须覆盖会话清理，避免清理后又出现新进程。
pub(super) fn lifecycle(id: &str) -> Result<Arc<Mutex<()>>, String> {
    if !valid_id(id) {
        return Err("Invalid plugin ID".into());
    }
    let mut locks = LIFECYCLES.lock().unwrap();
    locks.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = locks.get(id).and_then(Weak::upgrade) {
        return Ok(lock);
    }
    let lock = Arc::new(Mutex::new(()));
    locks.insert(id.into(), Arc::downgrade(&lock));
    Ok(lock)
}
struct Job(String);
/// 登记插件操作和取消标记。
fn operation(id: &str) -> Result<Job, String> {
    if !valid_id(id) {
        return Err("Invalid plugin ID".into());
    }
    let mut jobs = JOBS.lock().unwrap();
    if jobs.contains_key(id) {
        return Err("Plugin is busy".into());
    }
    jobs.insert(id.into(), Arc::new(AtomicBool::new(false)));
    Ok(Job(id.into()))
}
impl Drop for Job {
    /// 任务结束后移除插件操作记录。
    fn drop(&mut self) {
        JOBS.lock().unwrap().remove(&self.0);
    }
}
/// 校验用于安装目录的插件标识。
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'.')
        && !id.starts_with('.')
        && !id.ends_with('.')
        && !id.contains("..")
        && !["con", "prn", "aux", "nul", "com1", "lpt1"].contains(&id.to_lowercase().as_str())
}
/// 检查包内相对路径。
fn relative(path: &str) -> bool {
    !path.is_empty()
        && Path::new(path)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
        && !path.contains('\\')
        && !path.contains(':')
}
/// 校验下载地址使用安全传输。
fn https(url: &str) -> Result<tauri::Url, String> {
    let url = tauri::Url::parse(url).map_err(|error| error.to_string())?;
    if url.scheme() != "https" || url.host_str().is_none() {
        return Err("Use an HTTPS download URL".into());
    }
    Ok(url)
}
/// 校验语言服务清单及对应安装方式的参数，供目录加载和安装共用。
/// 每个插件须声明 1 至 64 种语言，启动参数最多 128 个，扩展名必须指向已声明的语言。
/// 安装来源、可执行文件路径或可选摘要格式不合法时返回错误，此处不下载或校验安装包内容。
pub fn validate(manifest: &PluginManifest) -> Result<(), String> {
    if !valid_id(&manifest.id)
        || manifest.name.trim().is_empty()
        || manifest.languages.is_empty()
        || manifest.languages.len() > 64
        || manifest.args.len() > 128
    {
        return Err("Invalid language-service manifest".into());
    }
    if manifest.languages.iter().any(|id| !valid_id(id))
        || manifest
            .extensions
            .iter()
            .any(|(ext, language)| !valid_id(ext) || !manifest.languages.contains(language))
    {
        return Err("Invalid language or extension contribution".into());
    }
    let recipe = &manifest.install;
    match recipe.kind.as_str() {
        "npm" | "dotnet" => {
            if recipe.packages.is_empty()
                || recipe.packages.len() > 16
                || !relative(&recipe.executable)
                || recipe.executable.contains('/')
                || recipe.packages.iter().any(|package| {
                    package.starts_with('-')
                        || package.is_empty()
                        || !package
                            .bytes()
                            .all(|byte| byte.is_ascii_alphanumeric() || b"@/._-+^~".contains(&byte))
                })
            {
                return Err("Invalid package installer recipe".into());
            }
        }
        "github" => {
            if recipe.repository.split('/').count() != 2
                || recipe.repository.split('/').any(|part| !valid_id(part))
                || (recipe.asset.is_empty() && recipe.assets.is_empty())
                || recipe.assets.len() > 16
                || std::iter::once(&recipe.asset)
                    .filter(|name| !name.is_empty())
                    .chain(recipe.assets.values())
                    .any(|name| !relative(name) || name.contains('/'))
            {
                return Err("Invalid GitHub release recipe".into());
            }
            if !relative(&recipe.executable) {
                return Err("Invalid executable path".into());
            }
        }
        "archive" => {
            https(&recipe.url)?;
            if !relative(&recipe.executable) {
                return Err("Invalid executable path".into());
            }
        }
        "jdtls" => {}
        _ => return Err("Supported installers: npm, dotnet, github, archive, jdtls".into()),
    }
    if !recipe.sha256.is_empty()
        && (recipe.sha256.len() != 64
            || !recipe.sha256.bytes().all(|byte| byte.is_ascii_hexdigit()))
    {
        return Err("Invalid SHA-256 checksum".into());
    }
    Ok(())
}
/// 定位语言插件安装根目录。
fn root(app: &AppHandle) -> Result<PathBuf, String> {
    let root = crate::editor_data_dir(app)
        .map_err(|error| error.to_string())?
        .join("language-plugins");
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    root.canonicalize()
        .map(normal_path)
        .map_err(|error| error.to_string())
}

/// 把 Windows 规范路径中的扩展长度前缀转换为外部工具能识别的盘符或共享路径，其他平台原样返回。
/// 调用方应先完成路径解析和归属检查。此转换只调整写法，不检查目标是否存在。
pub(super) fn normal_path(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let value = path.to_string_lossy();
        if let Some(path) = value.strip_prefix("\\\\?\\UNC\\") {
            return PathBuf::from(format!("\\\\{path}"));
        }
        if let Some(path) = value.strip_prefix("\\\\?\\") {
            return PathBuf::from(path);
        }
    }
    path
}
#[derive(Clone)]
struct Reporter(Option<AppHandle>);
/// 向前端发送安装进度。
fn progress(app: &Reporter, id: &str, phase: &str, percent: Option<u64>, text: &str) {
    let Some(app) = &app.0 else {
        return;
    };
    let _ = app.emit(
        "language-plugin-progress",
        json!({"id":id, "phase":phase, "percent":percent, "text":text}),
    );
}
/// 创建插件下载客户端。
fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .user_agent("MDE-Language-Plugins/1.0")
        .connect_timeout(Duration::from_secs(10))
        // blocking 客户端的等待上限逐次作用于读取，单请求 timeout 则会截断持续传输的大文件。
        .timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.url().scheme() != "https" || attempt.previous().len() >= 10 {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|error| error.to_string())
}
/// 读取远端文本资源。
fn text(client: &reqwest::blocking::Client, url: &str) -> Result<String, String> {
    https(url)?;
    let response = client
        .get(url)
        .timeout(Duration::from_secs(12))
        .send()
        .and_then(|response| response.error_for_status())
        .map_err(|error| error.to_string())?;
    let mut result = String::new();
    response
        .take(2 * 1024 * 1024 + 1)
        .read_to_string(&mut result)
        .map_err(|error| error.to_string())?;
    if result.len() > 2 * 1024 * 1024 {
        return Err("Catalog or release metadata exceeds 2 MB".into());
    }
    Ok(result)
}
/// 检查当前安装是否已被取消。
fn cancelled(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        Err("Installation cancelled".into())
    } else {
        Ok(())
    }
}
/// 下载进度里的体积文案。
///
/// 知道总大小时给出「已下载 / 总量」，否则只给已下载——早先无论是否知道总量都只印
/// 已下载，界面上就只看到"1 MB"，看不出还要下多久。小于 1 MB 用 KB，避免小文件
/// 被整数除法显示成 "0 MB"。
fn size_text(received: u64, total: Option<u64>) -> String {
    /// 把下载字节数格式化为易读单位。
    fn amount(bytes: u64) -> String {
        if bytes < 1024 * 1024 {
            format!("{:.0} KB", bytes as f64 / 1024.0)
        } else {
            format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
        }
    }
    match total.filter(|size| *size > 0) {
        Some(size) => format!("{} / {}", amount(received), amount(size)),
        None => amount(received),
    }
}
/// 给 GitHub 直链套上用户配置的加速前缀。
///
/// 各家加速服务的约定是"前缀 + 完整原始 URL"，前缀带不带结尾斜杠都要能用。
/// 没配前缀时原样返回，行为与从前完全一致。
fn accelerate(recipe: &InstallRecipe, url: String) -> String {
    let prefix = recipe.accelerator.trim();
    if prefix.is_empty() {
        url
    } else if prefix.ends_with('/') {
        format!("{prefix}{url}")
    } else {
        format!("{prefix}/{url}")
    }
}

/// 下载单个来源。镜像限定等待时间，拒绝被重定向到的登录页和空响应。
fn download_once(
    request: reqwest::blocking::RequestBuilder,
    format: &str,
    destination: &Path,
    checksum: &str,
    app: &Reporter,
    id: &str,
    cancel: &AtomicBool,
) -> Result<String, String> {
    let mut response = request
        .send()
        .and_then(|response| response.error_for_status())
        .map_err(|error| error.to_string())?;
    if response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.to_ascii_lowercase().starts_with("text/html"))
    {
        return Err("Expected a language server, received HTML".into());
    }
    let final_url = response.url().to_string();
    let total = response.content_length();
    if total.is_some_and(|size| size > 1024 * 1024 * 1024) {
        return Err("Download exceeds 1 GB".into());
    }
    let mut output = fs::File::create(destination).map_err(|error| error.to_string())?;
    let mut buffer = [0; 65536];
    let mut received = 0u64;
    let mut header = Vec::with_capacity(64);
    let mut hash = Sha256::new();
    let mut last = Instant::now() - Duration::from_secs(1);
    loop {
        cancelled(cancel)?;
        let count = response
            .read(&mut buffer)
            .map_err(|error| error.to_string())?;
        if count == 0 {
            break;
        }
        header.extend_from_slice(&buffer[..count.min(64 - header.len())]);
        received += count as u64;
        if received > 1024 * 1024 * 1024 {
            return Err("Download exceeds 1 GB".into());
        }
        output
            .write_all(&buffer[..count])
            .map_err(|error| error.to_string())?;
        hash.update(&buffer[..count]);
        if last.elapsed() > Duration::from_millis(200) {
            progress(
                app,
                id,
                "downloading",
                total
                    .filter(|size| *size > 0)
                    .map(|size| (received * 100 / size).min(100)),
                &size_text(received, total),
            );
            last = Instant::now();
        }
    }
    if !valid_download_header(format, &header) {
        return Err("Unexpected language server download format".into());
    }
    if !checksum.is_empty()
        && format!("{:x}", hash.finalize()) != checksum.trim_start_matches("sha256:").to_lowercase()
    {
        return Err("Download checksum mismatch".into());
    }
    Ok(final_url)
}

/// 验证安装包的文件头，拦截返回 HTTP 200 的网页和错误提示，避免把它们当作可执行文件。
fn valid_download_header(format: &str, header: &[u8]) -> bool {
    match format {
        "zip" => header.starts_with(b"PK\x03\x04"),
        "tar.gz" | "gz" => header.starts_with(&[0x1f, 0x8b]),
        _ => !header.is_empty() && !header.trim_ascii_start().starts_with(b"<"),
    }
}

/// 解压并校验安装包路径。
fn unpack(
    archive: &Path,
    format: &str,
    directory: &Path,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let mut expanded = 0u64;
    if format == "zip" {
        let mut archive =
            zip::ZipArchive::new(fs::File::open(archive).map_err(|error| error.to_string())?)
                .map_err(|error| error.to_string())?;
        for index in 0..archive.len() {
            cancelled(cancel)?;
            let mut entry = archive.by_index(index).map_err(|error| error.to_string())?;
            let name = entry
                .enclosed_name()
                .ok_or("Archive path escapes plugin directory")?;
            if entry
                .unix_mode()
                .is_some_and(|mode| mode & 0o170000 == 0o120000)
            {
                return Err("Archive symlinks are not supported".into());
            }
            expanded += entry.size();
            if expanded > 2 * 1024 * 1024 * 1024 {
                return Err("Expanded archive exceeds 2 GB".into());
            }
            let path = directory.join(name);
            if entry.is_dir() {
                fs::create_dir_all(&path).map_err(|error| error.to_string())?;
                continue;
            }
            fs::create_dir_all(path.parent().ok_or("Invalid archive path")?)
                .map_err(|error| error.to_string())?;
            let mut output = fs::File::create(&path).map_err(|error| error.to_string())?;
            std::io::copy(&mut entry, &mut output).map_err(|error| error.to_string())?;
            #[cfg(unix)]
            if let Some(mode) = entry.unix_mode() {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&path, fs::Permissions::from_mode(mode & 0o777))
                    .map_err(|error| error.to_string())?;
            }
        }
    } else if format == "tar.gz" {
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(
            fs::File::open(archive).map_err(|error| error.to_string())?,
        ));
        for entry in archive.entries().map_err(|error| error.to_string())? {
            cancelled(cancel)?;
            let mut entry = entry.map_err(|error| error.to_string())?;
            if !entry.header().entry_type().is_file() && !entry.header().entry_type().is_dir() {
                return Err("Archive links are not supported".into());
            }
            expanded += entry.size();
            if expanded > 2 * 1024 * 1024 * 1024 {
                return Err("Expanded archive exceeds 2 GB".into());
            }
            if !entry
                .unpack_in(directory)
                .map_err(|error| error.to_string())?
            {
                return Err("Archive path escapes plugin directory".into());
            }
        }
    } else if format == "gz" {
        let mut input = flate2::read::GzDecoder::new(
            fs::File::open(archive).map_err(|error| error.to_string())?,
        )
        .take(256 * 1024 * 1024 + 1);
        let mut output =
            fs::File::create(directory.join("rust-analyzer")).map_err(|error| error.to_string())?;
        let size = std::io::copy(&mut input, &mut output).map_err(|error| error.to_string())?;
        if size > 256 * 1024 * 1024 {
            return Err("Binary exceeds 256 MB".into());
        }
    } else {
        return Err("Unsupported archive format".into());
    }
    Ok(())
}
/// 定位可启动的服务程序。
fn executable(directory: &Path, name: &str) -> Option<PathBuf> {
    let suffixes: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd", ".bat", ""]
    } else {
        &[""]
    };
    suffixes
        .iter()
        .map(|suffix| directory.join(format!("{name}{suffix}")))
        .find(|path| path.is_file())
}
/// 查找指定的安装文件。
fn locate(directory: &Path, name: &str) -> Option<PathBuf> {
    if let Some(path) = executable(directory, name) {
        return Some(path);
    }
    // 发布包通常带一层顶级目录，只额外搜索这一层。
    fs::read_dir(directory)
        .ok()?
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .find_map(|entry| executable(&entry.path(), name))
}
/// 给每个安装尝试或服务进程单独分配临时目录。调用方持有目录到子进程退出，
/// 避免系统临时目录不可写、并行安装互相清理，也不修改宿主进程的环境。
pub(super) fn tool_runtime(
    cmd: &mut std::process::Command,
    parent: &Path,
) -> Result<tempfile::TempDir, String> {
    let directory = tempfile::Builder::new()
        .prefix("runtime-")
        .tempdir_in(parent)
        .map_err(|error| format!("Cannot create language tool temporary directory: {error}"))?;
    for variable in ["TEMP", "TMP", "TMPDIR"] {
        cmd.env(variable, directory.path());
    }
    Ok(directory)
}

/// 调用语言插件安装工具。
fn run_installer(
    mut cmd: std::process::Command,
    app: &Reporter,
    id: &str,
    cancel: &AtomicBool,
    timeout_secs: u64,
) -> Result<(), String> {
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|error| format!("Cannot start installer: {error}"))?;
    // 用 inspect_err：这里只是想借失败的机会清理子进程，并不改写错误本身。
    let tree = ProcessTree::attach(&child).inspect_err(|_| {
        let _ = child.kill();
        let _ = child.wait();
    })?;
    let tail = Arc::new(Mutex::new(String::new()));
    let mut readers = vec![];
    let streams: Vec<Box<dyn Read + Send>> = vec![
        Box::new(child.stdout.take().unwrap()),
        Box::new(child.stderr.take().unwrap()),
    ];
    for mut stream in streams {
        let app = app.clone();
        let id = id.to_string();
        let tail = tail.clone();
        readers.push(thread::spawn(move || {
            let mut buffer = [0; 2048];
            while let Ok(count) = stream.read(&mut buffer) {
                if count == 0 {
                    break;
                }
                let line = String::from_utf8_lossy(&buffer[..count]);
                let mut tail = tail.lock().unwrap();
                tail.push_str(&line);
                if tail.len() > 16384 {
                    let mut offset = tail.len() - 16384;
                    while !tail.is_char_boundary(offset) {
                        offset += 1;
                    }
                    *tail = tail[offset..].to_string();
                }
                progress(&app, &id, "installing", None, line.trim());
            }
        }));
    }
    let started = Instant::now();
    let status = loop {
        if cancel.load(Ordering::SeqCst) || started.elapsed() > Duration::from_secs(timeout_secs) {
            tree.terminate();
            let _ = child.kill();
            let _ = child.wait();
            break Err(if cancel.load(Ordering::SeqCst) {
                "Installation cancelled".to_string()
            } else {
                "Installer timed out".to_string()
            });
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => thread::sleep(Duration::from_millis(100)),
            Err(error) => {
                tree.terminate();
                let _ = child.kill();
                let _ = child.wait();
                break Err(error.to_string());
            }
        }
    };
    tree.terminate();
    for reader in readers {
        let _ = reader.join();
    }
    if !status?.success() {
        return Err(format!("Installer failed: {}", tail.lock().unwrap().trim()));
    }
    Ok(())
}
/// 从发行版中选择平台资源。
fn release_asset<'a>(recipe: &'a InstallRecipe, target: &str) -> Result<&'a str, String> {
    if recipe.assets.is_empty() {
        return Ok(&recipe.asset);
    }
    recipe
        .assets
        .get(target)
        .map(String::as_str)
        .ok_or_else(|| format!("No language-server release for {target}"))
}

/// 将服务二进制文件安装到目标位置。
fn install_binary(archive: &Path, directory: &Path, executable: &str) -> Result<(), String> {
    if !relative(executable) {
        return Err("Invalid executable path".into());
    }
    let mut binary = directory.join(executable);
    if cfg!(windows) && binary.extension().is_none() {
        binary.set_extension("exe");
    }
    fs::create_dir_all(binary.parent().ok_or("Invalid executable path")?)
        .map_err(|error| error.to_string())?;
    fs::copy(archive, binary).map_err(|error| error.to_string())?;
    Ok(())
}

/// 确定当前原生平台的目标标识。
fn native_target() -> Result<String, String> {
    let architecture = match std::env::consts::ARCH {
        "x86_64" => "x86_64",
        "aarch64" => "aarch64",
        "x86" => "i686",
        _ => return Err("Unsupported CPU architecture".into()),
    };
    let system = match std::env::consts::OS {
        "windows" => "pc-windows-msvc",
        "linux" => "unknown-linux-gnu",
        "macos" => "apple-darwin",
        _ => return Err("Local language services are available on desktop only".into()),
    };
    Ok(format!("{architecture}-{system}"))
}
/// 按包类型部署语言服务。
fn install_payload(
    manifest: &PluginManifest,
    directory: &Path,
    app: &Reporter,
    cancel: &AtomicBool,
) -> Result<(String, Vec<String>, String), String> {
    let recipe = &manifest.install;
    let mut version = manifest.version.clone();
    let command_path;
    let mut args = manifest.args.clone();
    match recipe.kind.as_str() {
        "npm" => {
            command_path = sources::install_tool(manifest, directory, app, cancel)?;
            if let Some(package) = recipe.packages.first() {
                let name = if package.starts_with('@') {
                    package
                        .rsplit_once('@')
                        .filter(|(name, _)| !name.is_empty())
                        .map(|(name, _)| name)
                        .unwrap_or(package)
                } else {
                    package.split('@').next().unwrap_or(package)
                };
                if let Ok(data) = fs::read_to_string(
                    directory
                        .join("node_modules")
                        .join(name)
                        .join("package.json"),
                ) {
                    version = serde_json::from_str::<Value>(&data)
                        .ok()
                        .and_then(|value| value["version"].as_str().map(str::to_string))
                        .unwrap_or(version);
                }
            }
        }
        "dotnet" => {
            command_path = sources::install_tool(manifest, directory, app, cancel)?;
        }
        "github" | "archive" | "jdtls" => {
            let client = client()?;
            let (urls, format, checksum) = if recipe.kind == "github" {
                let format = if recipe.format == "native" {
                    if cfg!(windows) {
                        "zip"
                    } else {
                        "gz"
                    }
                } else {
                    recipe.format.as_str()
                };
                let target = native_target()?;
                let asset_name = release_asset(recipe, &target)?
                    .replace("{target}", &target)
                    .replace("{archive}", format);
                let (urls, checksum) = sources::github(&client, manifest, &asset_name);
                (urls, format.to_string(), checksum)
            } else if recipe.kind == "jdtls" {
                let name =
                    sources::try_sources(&sources::eclipse("latest.txt"), cancel, |url, _| {
                        let name = text(&client, url)?.trim().to_owned();
                        if !relative(&name)
                            || name.contains('/')
                            || !name.starts_with("jdt-language-server-")
                            || !name.ends_with(".tar.gz")
                        {
                            return Err("Invalid JDT LS release name".into());
                        }
                        Ok(name)
                    })?;
                version = name
                    .trim_start_matches("jdt-language-server-")
                    .trim_end_matches(".tar.gz")
                    .into();
                (
                    sources::eclipse(&name).to_vec(),
                    "tar.gz".into(),
                    String::new(),
                )
            } else {
                (
                    vec![recipe.url.clone()],
                    recipe.format.clone(),
                    recipe.sha256.clone(),
                )
            };
            let archive = directory.join(".download");
            let final_url = sources::try_sources(&urls, cancel, |url, _| {
                let address = https(url)?;
                progress(
                    app,
                    &manifest.id,
                    "downloading",
                    None,
                    address.host_str().unwrap_or_default(),
                );
                download_once(
                    client.get(url),
                    &format,
                    &archive,
                    &checksum,
                    app,
                    &manifest.id,
                    cancel,
                )
            })?;
            if recipe.kind == "github" {
                if let Some(rest) = urls
                    .last()
                    .and_then(|url| url.split_once("/releases/download/"))
                    .or_else(|| final_url.split_once("/releases/download/"))
                {
                    version = rest.1.split('/').next().unwrap_or(&version).to_string();
                }
            }
            progress(app, &manifest.id, "extracting", None, "");
            if format == "binary" {
                cancelled(cancel)?;
                install_binary(&archive, directory, &recipe.executable)?;
            } else {
                unpack(&archive, &format, directory, cancel)?;
            }
            fs::remove_file(&archive).map_err(|error| error.to_string())?;
            if recipe.kind == "jdtls" {
                let (java, _) = crate::script_runner::find_runtime("java", None)?;
                let launcher = fs::read_dir(directory.join("plugins"))
                    .map_err(|error| error.to_string())?
                    .flatten()
                    .find(|entry| {
                        entry
                            .file_name()
                            .to_string_lossy()
                            .starts_with("org.eclipse.equinox.launcher_")
                            && entry
                                .path()
                                .extension()
                                .is_some_and(|extension| extension == "jar")
                    })
                    .ok_or("JDT LS launcher is missing")?
                    .path();
                let configuration = if cfg!(windows) {
                    "config_win"
                } else if cfg!(target_os = "macos") {
                    "config_mac"
                } else {
                    "config_linux"
                };
                args = vec![
                    "-Declipse.application=org.eclipse.jdt.ls.core.id1".into(),
                    "-Dosgi.bundles.defaultStartLevel=4".into(),
                    "-Declipse.product=org.eclipse.jdt.ls.core.product".into(),
                    "-Xmx1G".into(),
                    "--add-modules=ALL-SYSTEM".into(),
                    "--add-opens".into(),
                    "java.base/java.util=ALL-UNNAMED".into(),
                    "--add-opens".into(),
                    "java.base/java.lang=ALL-UNNAMED".into(),
                    "-jar".into(),
                    launcher.to_string_lossy().into_owned(),
                    "-configuration".into(),
                    directory.join(configuration).to_string_lossy().into_owned(),
                ];
                args.extend(manifest.args.clone());
                command_path = java;
            } else {
                command_path = locate(directory, &recipe.executable)
                    .ok_or("Archive does not contain the declared executable")?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let mut permissions = fs::metadata(&command_path)
                        .map_err(|error| error.to_string())?
                        .permissions();
                    permissions.set_mode(permissions.mode() | 0o700);
                    fs::set_permissions(&command_path, permissions)
                        .map_err(|error| error.to_string())?;
                }
            }
        }
        _ => return Err("Unsupported installer".into()),
    }
    Ok((command_path.to_string_lossy().into_owned(), args, version))
}
/// 读取已安装插件的元数据。
fn read_installed(directory: &Path) -> Result<InstalledPlugin, String> {
    serde_json::from_slice(
        &fs::read(directory.join("plugin.json")).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())
}
/// 根据插件标识和文档语言读取可启动的安装记录。插件忙碌、已禁用、安装记录不可读或语言不匹配时返回错误。
pub fn resolve(app: &AppHandle, id: &str, language: &str) -> Result<InstalledPlugin, String> {
    if !valid_id(id) {
        return Err("Invalid plugin ID".into());
    }
    if JOBS.lock().unwrap().contains_key(id) {
        return Err("Plugin is busy".into());
    }
    let plugin = read_installed(&root(app)?.join(id))?;
    if !plugin.enabled || !plugin.manifest.languages.iter().any(|id| id == language) {
        return Err("Language plugin is disabled or does not support this document".into());
    }
    Ok(plugin)
}
/// 枚举本地语言插件安装记录，包含已停用的插件。无法打开根目录时返回错误，跳过名称无效或记录损坏的单项。
#[tauri::command]
pub async fn list_language_plugins(app: AppHandle) -> Result<Vec<InstalledPlugin>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut result = vec![];
        for entry in fs::read_dir(root(&app)?)
            .map_err(|error| error.to_string())?
            .flatten()
        {
            if entry.path().is_dir() && valid_id(&entry.file_name().to_string_lossy()) {
                if let Ok(plugin) = read_installed(&entry.path()) {
                    result.push(plugin);
                }
            }
        }
        Ok(result)
    })
    .await
    .map_err(|error| error.to_string())?
}
/// 从 HTTPS 地址读取语言插件目录，最多接收 2 MiB 的 UTF-8 JSON 和 500 条清单。
/// 逐项校验并检查标识唯一性，任意一项不合法即拒绝整份目录。
#[tauri::command]
pub async fn fetch_language_catalog(url: String) -> Result<Vec<PluginManifest>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let manifests: Vec<PluginManifest> =
            serde_json::from_str(&text(&client()?, &url)?).map_err(|error| error.to_string())?;
        if manifests.len() > 500 {
            return Err("Catalog exceeds 500 plugins".into());
        }
        let mut ids = HashSet::new();
        for manifest in &manifests {
            validate(manifest)?;
            if !ids.insert(&manifest.id) {
                return Err("Duplicate plugin ID".into());
            }
        }
        Ok(manifests)
    })
    .await
    .map_err(|error| error.to_string())?
}
/// 按校验后的清单安装桌面语言插件，向前端报告进度并返回安装记录。已有安装目录时直接读取原记录。
/// 同一插件只允许一个管理任务。新包在临时目录内安装，写好启用状态和启动参数后才将目录移到正式位置。
#[tauri::command]
pub async fn install_language_plugin(
    app: AppHandle,
    manifest: PluginManifest,
) -> Result<InstalledPlugin, String> {
    validate(&manifest)?;
    if cfg!(target_os = "android") {
        return Err("Language plugins require the desktop app".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut jobs = JOBS.lock().unwrap();
        if jobs.contains_key(&manifest.id) {
            return Err("Plugin is busy".into());
        }
        jobs.insert(manifest.id.clone(), cancel.clone());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _job = Job(manifest.id.clone());
        let result = (|| {
            let root = root(&app)?;
            let destination = root.join(&manifest.id);
            if destination.exists() {
                return read_installed(&destination);
            }
            let temporary = tempfile::Builder::new()
                .prefix(".install-")
                .tempdir_in(&root)
                .map_err(|error| error.to_string())?;
            progress(
                &Reporter(Some(app.clone())),
                &manifest.id,
                "preparing",
                None,
                "",
            );
            let (command, args, version) = install_payload(
                &manifest,
                temporary.path(),
                &Reporter(Some(app.clone())),
                &cancel,
            )?;
            cancelled(&cancel)?;
            // 把命令和参数中的暂存路径改成最终路径，再整体提交安装目录。
            let staging = temporary.path().to_string_lossy();
            let target = destination.to_string_lossy();
            let plugin = InstalledPlugin {
                manifest: manifest.clone(),
                enabled: true,
                installed_version: version,
                command: command.replace(staging.as_ref(), target.as_ref()),
                args: args
                    .into_iter()
                    .map(|argument| argument.replace(staging.as_ref(), target.as_ref()))
                    .collect(),
            };
            fs::write(
                temporary.path().join("plugin.json"),
                serde_json::to_vec_pretty(&plugin).map_err(|error| error.to_string())?,
            )
            .map_err(|error| error.to_string())?;
            fs::rename(temporary.path(), &destination).map_err(|error| error.to_string())?;
            Ok(plugin)
        })();
        match &result {
            Ok(_) => progress(
                &Reporter(Some(app.clone())),
                &manifest.id,
                "complete",
                Some(100),
                "",
            ),
            Err(error) => progress(
                &Reporter(Some(app.clone())),
                &manifest.id,
                "error",
                None,
                error,
            ),
        }
        result
    })
    .await
    .map_err(|error| error.to_string())?
}
/// 请求取消指定插件的安装。安装任务在检查点读取标记，此调用不等待任务退出，找不到任务时直接返回。
#[tauri::command]
pub fn cancel_language_plugin_install(id: String) {
    if let Some(cancel) = JOBS.lock().unwrap().get(&id) {
        cancel.store(true, Ordering::SeqCst);
    }
}
/// 为所有在途插件任务设置取消标记，供应用退出时通知安装流程停止。
pub(super) fn cancel_all() {
    for cancel in JOBS.lock().unwrap().values() {
        cancel.store(true, Ordering::SeqCst);
    }
}
/// 原子更新安装记录中的启用状态，成功后停止该插件已有的语言服务会话，后续由编辑器按需重新连接。
/// 同一插件已有管理任务或记录读写失败时返回错误。
#[tauri::command]
pub async fn set_language_plugin_enabled(
    app: AppHandle,
    id: String,
    enabled: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = operation(&id)?;
        let lifecycle = lifecycle(&id)?;
        let _lifecycle = lifecycle.lock().unwrap();
        let path = root(&app)?.join(&id);
        let mut plugin = read_installed(&path)?;
        plugin.enabled = enabled;
        atomic_write(
            &path.join("plugin.json"),
            &serde_json::to_vec_pretty(&plugin).map_err(|error| error.to_string())?,
        )?;
        crate::lsp::stop_plugin(&id);
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}
/// 移除受管理的插件目录。
fn remove_package(root: &Path, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err("Invalid plugin ID".into());
    }
    let path = root.join(id);
    if !path.exists() {
        return Ok(());
    }
    let resolved = path
        .canonicalize()
        .map(normal_path)
        .map_err(|error| error.to_string())?;
    let root_identity = root
        .canonicalize()
        .map(normal_path)
        .map_err(|error| error.to_string())?;
    if !resolved.starts_with(&root_identity)
        || resolved == root_identity
        || fs::symlink_metadata(&path)
            .map_err(|error| error.to_string())?
            .file_type()
            .is_symlink()
    {
        return Err("Plugin path is outside the managed directory".into());
    }
    fs::remove_dir_all(path).map_err(|error| error.to_string())
}
/// 先停止插件所属的语言服务，再删除受管目录内的安装包。目录已不存在时视为成功。
/// 拒绝符号链接、越界路径和并发管理操作。删除失败不会自动重启已经停止的会话。
#[tauri::command]
pub async fn uninstall_language_plugin(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = operation(&id)?;
        let lifecycle = lifecycle(&id)?;
        let _lifecycle = lifecycle.lock().unwrap();
        crate::lsp::stop_plugin(&id);
        remove_package(&root(&app)?, &id)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;

    /// 同时运行的安装程序不能共享临时文件，失败重试或正常退出时都应清理目录。
    #[test]
    fn tool_runtime_is_private_and_scoped() {
        let root = tempfile::tempdir().unwrap();
        let mut cmd = command("dotnet");
        let first = tool_runtime(&mut cmd, root.path()).unwrap();
        let second = tool_runtime(&mut command("npm"), root.path()).unwrap();
        let path = first.path().to_owned();
        assert_ne!(path, second.path());
        for key in ["TEMP", "TMP", "TMPDIR"] {
            let value = cmd.get_envs().find(|(name, _)| *name == key).unwrap().1;
            assert_eq!(value, Some(path.as_os_str()));
        }
        fs::write(path.join("probe"), b"ok").unwrap();
        drop(first);
        assert!(!path.exists());
        assert!(second.path().exists());
    }

    /// 验证下载加速前缀保留原始地址。
    #[test]
    fn accelerator_prefix_wraps_the_original_github_url() {
        let mut recipe = InstallRecipe {
            kind: "github".into(),
            packages: vec![],
            executable: String::new(),
            repository: "fwcd/kotlin-language-server".into(),
            asset: String::new(),
            assets: HashMap::new(),
            format: "zip".into(),
            url: String::new(),
            sha256: String::new(),
            accelerator: String::new(),
        };
        let original = "https://github.com/x/y/releases/latest/download/z.zip".to_string();
        // 没配前缀：原样直连，行为与从前一致。
        assert_eq!(accelerate(&recipe, original.clone()), original);
        // 前缀带不带结尾斜杠都要拼对，且不能吃掉原始 URL 的 https://
        recipe.accelerator = "https://ghfast.top/".into();
        assert_eq!(
            accelerate(&recipe, original.clone()),
            "https://ghfast.top/https://github.com/x/y/releases/latest/download/z.zip"
        );
        recipe.accelerator = "https://ghfast.top".into();
        assert_eq!(
            accelerate(&recipe, original),
            "https://ghfast.top/https://github.com/x/y/releases/latest/download/z.zip"
        );
    }

    /// 验证已知总量时的下载进度。
    #[test]
    fn download_size_text_shows_total_when_known() {
        // 知道总量：给出"已下载 / 总量"，界面上才看得出还要下多久。
        assert_eq!(
            size_text(3 * 1024 * 1024, Some(30 * 1024 * 1024)),
            "3.0 MB / 30.0 MB"
        );
        // 不知道总量（没有 content-length）：退回只报已下载。
        assert_eq!(size_text(3 * 1024 * 1024, None), "3.0 MB");
        // 总量为 0 视为未知，不能显示成 "3.0 MB / 0.0 MB"。
        assert_eq!(size_text(3 * 1024 * 1024, Some(0)), "3.0 MB");
        // 小文件用 KB，避免整数除法把 400 KB 显示成 0 MB。
        assert_eq!(size_text(400 * 1024, Some(900 * 1024)), "400 KB / 900 KB");
        assert_eq!(size_text(0, Some(900 * 1024)), "0 KB / 900 KB");
    }

    /// 验证 Marksman 平台资源选择和安装。
    #[test]
    fn marksman_platform_assets_and_binary_installation() {
        let catalog: Vec<PluginManifest> =
            serde_json::from_str(include_str!("../../src/configs/language-plugins.json")).unwrap();
        let mut plugin = catalog
            .into_iter()
            .find(|item| item.id == "mde.marksman")
            .unwrap();
        validate(&plugin).unwrap();
        assert_eq!(
            release_asset(&plugin.install, "x86_64-pc-windows-msvc").unwrap(),
            "marksman.exe"
        );
        assert_eq!(
            release_asset(&plugin.install, "aarch64-unknown-linux-gnu").unwrap(),
            "marksman-linux-arm64"
        );
        assert!(release_asset(&plugin.install, "unsupported").is_err());
        plugin
            .install
            .assets
            .insert("x86_64-pc-windows-msvc".into(), "../escape.exe".into());
        assert!(validate(&plugin).is_err());
        let temporary = tempfile::tempdir().unwrap();
        let source = temporary.path().join(".download");
        fs::write(&source, b"server binary").unwrap();
        install_binary(&source, temporary.path(), "bin/marksman").unwrap();
        assert_eq!(
            fs::read(locate(temporary.path(), "bin/marksman").unwrap()).unwrap(),
            b"server binary"
        );
        assert!(install_binary(&source, temporary.path(), "../escape").is_err());
    }
    /// 验证外部程序路径不带扩展前缀。
    #[test]
    #[cfg(windows)]
    fn external_program_paths_have_no_verbatim_prefix() {
        assert_eq!(
            normal_path(PathBuf::from(r"\\?\C:\Users\test\plugins")),
            PathBuf::from(r"C:\Users\test\plugins")
        );
        assert_eq!(
            normal_path(PathBuf::from(r"\\?\UNC\server\share\plugins")),
            PathBuf::from(r"\\server\share\plugins")
        );
    }

    /// 验证联网安装、启动和卸载。
    #[test]
    #[ignore = "downloads and executes upstream language servers; requires their runtimes"]
    fn online_install_launch_and_uninstall() {
        let catalog: Vec<PluginManifest> =
            serde_json::from_str(include_str!("../../src/configs/language-plugins.json")).unwrap();
        let selected = std::env::var("MOKIDOWN_PLUGIN_SMOKE").unwrap_or(
            "mde.typescript,mde.html,mde.css,mde.pyright,mde.csharp,mde.kotlin,mde.java,mde.rust"
                .into(),
        );
        let temporary = tempfile::tempdir().unwrap();
        let root = normal_path(temporary.path().canonicalize().unwrap());
        for manifest in catalog
            .iter()
            .filter(|plugin| selected.split(',').any(|id| id == plugin.id))
        {
            let stage = root.join("stage");
            fs::create_dir(&stage).unwrap();
            eprintln!("Installing {}", manifest.id);
            let (program, args, version) =
                install_payload(manifest, &stage, &Reporter(None), &AtomicBool::new(false))
                    .unwrap();
            let destination = root.join(&manifest.id);
            eprintln!("{} installed: {} {:?}", manifest.id, program, args);
            fs::rename(&stage, &destination).unwrap();
            let old = stage.to_string_lossy();
            let new = destination.to_string_lossy();
            let program = program.replace(old.as_ref(), new.as_ref());
            let plugin = InstalledPlugin {
                manifest: manifest.clone(),
                enabled: true,
                installed_version: version.clone(),
                command: program.clone(),
                args: args.clone(),
            };
            let extension = if manifest.id == "mde.kotlin" {
                "kt"
            } else {
                manifest.extensions.keys().next().unwrap().as_str()
            };
            let file = root.join(format!("main.{extension}"));
            if manifest.id == "mde.rust" {
                fs::write(&file, "fn apple_function() {}\nfn main() { appl\n").unwrap();
            }
            if manifest.id == "mde.kotlin" {
                fs::write(&file, "fun appleFunction() = 42\nfun main() { appl }\n").unwrap();
            }
            let options = crate::lsp::server_options(&plugin, &file, true).unwrap();
            let mut cmd = command(program);
            cmd.args(
                args.iter()
                    .map(|arg| arg.replace(old.as_ref(), new.as_ref())),
            )
            .current_dir(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
            if manifest.install.kind == "jdtls" {
                cmd.arg("-data").arg(root.join("jdt-data"));
            }
            // 复用桌面端启动 Kotlin 语言服务器时的环境变量和类路径配置。
            let _kotlin_classpath = if manifest.id == "mde.kotlin" {
                crate::lsp::configure_kotlin(&mut cmd, Path::new(&plugin.command), true, &root)
                    .unwrap()
            } else {
                None
            };
            let mut child = cmd.spawn().unwrap();
            let tree = ProcessTree::attach(&child).unwrap();
            let mut errors = child.stderr.take().unwrap();
            let error_reader = thread::spawn(move || {
                let mut output = Vec::new();
                errors.read_to_end(&mut output).unwrap();
                String::from_utf8_lossy(&output).into_owned()
            });
            let (send, receive) = std::sync::mpsc::channel();
            let stdout = child.stdout.take().unwrap();
            let reader = thread::spawn(move || {
                let mut input = std::io::BufReader::new(stdout);
                loop {
                    match crate::lsp::read_message(&mut input) {
                        Ok(Some(message)) => {
                            if send.send(message).is_err() {
                                break;
                            }
                        }
                        Ok(None) => break,
                        Err(error) => {
                            eprintln!("LSP framing error: {error}");
                            break;
                        }
                    }
                }
            });
            let mut input = child.stdin.take().unwrap();
            let root_uri = tauri::Url::from_directory_path(&root).unwrap().to_string();
            crate::lsp::write_message(&mut input, &json!({"jsonrpc":"2.0", "id":1, "method":"initialize", "params":{
                "processId":null, "rootUri":root_uri, "workspaceFolders":[{"uri":root_uri,"name":"test"}],
                "capabilities":{"general":{"positionEncodings":["utf-16"]},"workspace":{"configuration":true},"textDocument":{"diagnostic":{}}}, "initializationOptions":options
            }})).unwrap();
            let initialized = loop {
                match receive.recv_timeout(Duration::from_secs(90)) {
                    Ok(message) if message["id"] == 1 && message.get("method").is_none() => {
                        eprintln!(
                            "{} initialized: {}",
                            manifest.id,
                            message.get("error").unwrap_or(&json!("ok"))
                        );
                        break message.get("result").is_some();
                    }
                    Ok(message)
                        if message.get("method").is_some() && message.get("id").is_some() =>
                    {
                        crate::lsp::write_message(
                            &mut input,
                            &json!({"jsonrpc":"2.0", "id":message["id"], "result":null}),
                        )
                        .unwrap();
                    }
                    Ok(_) => {}
                    Err(_) => break false,
                }
            };
            let mut functional = true;
            if initialized && (manifest.id == "mde.kotlin" || manifest.id == "mde.rust") {
                let (language, source) = if manifest.id == "mde.rust" {
                    ("rust", "fn apple_function() {}\nfn main() { appl\n")
                } else {
                    ("kotlin", "fun appleFunction() = 42\nfun main() { appl }\n")
                };
                fs::write(&file, source).unwrap();
                let uri = tauri::Url::from_file_path(&file).unwrap().to_string();
                crate::lsp::write_message(
                    &mut input,
                    &json!({"jsonrpc":"2.0","method":"initialized","params":{}}),
                )
                .unwrap();
                crate::lsp::write_message(&mut input, &json!({"jsonrpc":"2.0","method":"textDocument/didOpen","params":{"textDocument":{"uri":uri,"languageId":language,"version":1,"text":source}}})).unwrap();
                let started = Instant::now();
                let mut request_id = 2;
                let mut completion = false;
                let mut diagnostics = false;
                while started.elapsed() < Duration::from_secs(60) && (!completion || !diagnostics) {
                    let method = if completion && language == "rust" {
                        "textDocument/diagnostic"
                    } else {
                        "textDocument/completion"
                    };
                    let character = if language == "rust" { 16 } else { 17 };
                    crate::lsp::write_message(&mut input, &json!({"jsonrpc":"2.0","id":request_id,"method":method,"params":{"textDocument":{"uri":uri},"position":{"line":1,"character":character}}})).unwrap();
                    loop {
                        if started.elapsed() >= Duration::from_secs(60) {
                            break;
                        }
                        let Ok(message) = receive.recv_timeout(Duration::from_secs(10)) else {
                            break;
                        };
                        if message["method"] == "textDocument/publishDiagnostics"
                            && message["params"]["uri"] == uri
                        {
                            diagnostics |= message["params"]["diagnostics"]
                                .as_array()
                                .is_some_and(|items| !items.is_empty());
                        }
                        if message.get("method").is_some() && message.get("id").is_some() {
                            let result = if message["method"] == "workspace/configuration" {
                                json!(message["params"]["items"]
                                    .as_array()
                                    .unwrap()
                                    .iter()
                                    .map(|_| options.clone())
                                    .collect::<Vec<_>>())
                            } else {
                                Value::Null
                            };
                            crate::lsp::write_message(
                                &mut input,
                                &json!({"jsonrpc":"2.0","id":message["id"],"result":result}),
                            )
                            .unwrap();
                        } else if message["id"] == request_id && message.get("method").is_none() {
                            let result = &message["result"];
                            if method == "textDocument/diagnostic" && request_id < 8 {
                                eprintln!("Diagnostic response: {message}");
                            }
                            if method == "textDocument/completion" {
                                completion |= result
                                    .as_array()
                                    .or_else(|| result["items"].as_array())
                                    .is_some_and(|items| {
                                        items.iter().any(|item| {
                                            item["label"]
                                                .as_str()
                                                .is_some_and(|label| label.contains("apple"))
                                        })
                                    });
                            } else {
                                diagnostics |= result["items"]
                                    .as_array()
                                    .is_some_and(|items| !items.is_empty());
                            }
                            break;
                        }
                    }
                    request_id += 1;
                    thread::sleep(Duration::from_millis(500));
                }
                functional = completion && diagnostics;
                eprintln!(
                    "{} actual completion: {completion}, diagnostics: {diagnostics}",
                    manifest.id
                );
                if functional && language == "kotlin" {
                    let valid = "import kotlin.random.Random\nopen class Animal { open fun eat() { println(\"I can eat\") } }\nclass Bird : Animal() { fun fly(): Unit { println(Random.nextInt(1, 100)) } }\nfun main() { val bird = Bird(); bird.fly(); bird.eat(); println(listOf(1, 2).joinToString()) }\n";
                    crate::lsp::write_message(&mut input, &json!({"jsonrpc":"2.0","method":"textDocument/didChange","params":{"textDocument":{"uri":uri,"version":2},"contentChanges":[{"text":valid}]}})).unwrap();
                    let deadline = Instant::now();
                    let mut clean = false;
                    while deadline.elapsed() < Duration::from_secs(30) {
                        let Ok(message) = receive.recv_timeout(Duration::from_secs(5)) else {
                            continue;
                        };
                        if message["method"] == "textDocument/publishDiagnostics"
                            && message["params"]["uri"] == uri
                        {
                            eprintln!("Kotlin stdlib diagnostics: {}", message["params"]);
                            if message["params"]["version"] == 2
                                || message["params"]["version"].is_null()
                            {
                                clean = message["params"]["diagnostics"].as_array().is_some_and(
                                    |items| items.iter().all(|item| item["severity"] != 1),
                                );
                                break;
                            }
                        }
                    }
                    functional &= clean;
                    eprintln!(
                        "Kotlin Unit/println/Random/inheritance standard-library fixture: {clean}"
                    );
                }
            }
            tree.terminate();
            let _ = child.kill();
            let _ = child.wait();
            drop(input);
            let _ = reader.join();
            let stderr = error_reader.join().unwrap();
            assert!(
                initialized && functional,
                "{} failed to initialize: {}",
                manifest.id,
                stderr
            );
            remove_package(&root, &manifest.id).unwrap();
            assert!(!destination.exists());
            eprintln!(
                "{} {version}: installed, initialized and uninstalled",
                manifest.id
            );
        }
    }
    /// 核对目录覆盖的语言与定义有效性。
    #[test]
    fn catalog_is_valid_and_contributes_all_requested_languages() {
        let catalog: Vec<PluginManifest> =
            serde_json::from_str(include_str!("../../src/configs/language-plugins.json")).unwrap();
        let languages: HashSet<_> = catalog
            .iter()
            .flat_map(|plugin| {
                validate(plugin).unwrap();
                plugin.languages.clone()
            })
            .collect();
        for language in [
            "javascript",
            "html",
            "css",
            "python",
            "csharp",
            "kotlin",
            "java",
            "rust",
        ] {
            assert!(languages.contains(language));
        }
    }
    /// 验证卸载范围局限于目标包。
    #[test]
    fn uninstall_is_confined_to_one_managed_package() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().canonicalize().unwrap();
        fs::create_dir(root.join("example.go")).unwrap();
        fs::create_dir(root.join("example.rust")).unwrap();
        fs::write(root.join("example.go/server"), "binary").unwrap();
        assert!(remove_package(&root, "../").is_err());
        remove_package(&root, "example.go").unwrap();
        assert!(!root.join("example.go").exists());
        assert!(root.join("example.rust").exists());
    }
    /// 验证卸载等待启动任务结束后再清理。
    #[test]
    fn uninstall_waits_for_inflight_start_before_stopping_and_removing() {
        use std::sync::{atomic::AtomicUsize, mpsc};
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().canonicalize().unwrap();
        fs::create_dir(root.join("race.rust")).unwrap();
        let session_count = Arc::new(AtomicUsize::new(0));
        let start = lifecycle("race.rust").unwrap();
        let starting = start.lock().unwrap();
        let (entered, waiting) = mpsc::channel();
        let stopped_count = session_count.clone();
        let root_copy = root.clone();
        let uninstall = thread::spawn(move || {
            let lock = lifecycle("race.rust").unwrap();
            assert!(lock.try_lock().is_err());
            entered.send(()).unwrap();
            let _uninstalling = lock.lock().unwrap();
            stopped_count.store(0, Ordering::SeqCst);
            remove_package(&root_copy, "race.rust").unwrap();
        });
        waiting.recv_timeout(Duration::from_secs(2)).unwrap();
        session_count.store(1, Ordering::SeqCst); // 模拟已选定的语言服务器完成启动。
        drop(starting);
        uninstall.join().unwrap();
        assert_eq!(session_count.load(Ordering::SeqCst), 0);
        assert!(!root.join("race.rust").exists());
    }
    /// 验证解压拒绝上级路径并保留正常文件。
    #[test]
    fn zip_extraction_rejects_parent_paths_and_extracts_files() {
        let temporary = tempfile::tempdir().unwrap();
        let archive = temporary.path().join("test.zip");
        let mut writer = zip::ZipWriter::new(fs::File::create(&archive).unwrap());
        writer
            .start_file("bin/server", zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(b"language service").unwrap();
        writer.finish().unwrap();
        let destination = temporary.path().join("plugin");
        fs::create_dir(&destination).unwrap();
        unpack(&archive, "zip", &destination, &AtomicBool::new(false)).unwrap();
        assert_eq!(
            fs::read(destination.join("bin/server")).unwrap(),
            b"language service"
        );
        let mut writer = zip::ZipWriter::new(fs::File::create(&archive).unwrap());
        writer
            .start_file("../escape", zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(b"bad").unwrap();
        writer.finish().unwrap();
        assert!(unpack(&archive, "zip", &destination, &AtomicBool::new(false)).is_err());
        assert!(!temporary.path().join("escape").exists());
    }
}
