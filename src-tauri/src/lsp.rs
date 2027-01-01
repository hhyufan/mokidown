//! 通过标准输入输出连接本地语言服务，直接传递进程参数，无需监听 TCP 端口或拼接 shell 命令。
use crate::script_runner::{command, ProcessTree};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};
#[cfg(not(all(windows, debug_assertions)))]
use tauri::Manager;
use tauri::{AppHandle, Emitter};
use tempfile::TempDir;

mod definition_source;
mod markdown_links;

const MAX_MESSAGE: usize = 16 * 1024 * 1024;
/// 语言服务启动参数，用会话标识关联后续消息，并提供文档来源及可选的启动命令。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRequest {
    session_id: String,
    plugin_id: String,
    language: String,
    file_path: Option<String>,
    file_name: String,
    source: String,
    command: Option<String>,
    args: Option<Vec<String>>,
}
/// 语言服务启动回执，提供实际的文档和工作区 URI、进程信息及初始化选项。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    uri: String,
    root_uri: String,
    file_path: String,
    process_id: u32,
    standalone: bool,
    initialization_options: Value,
}
struct Session {
    plugin_id: String,
    workspace_root: PathBuf,
    extensions: Vec<String>,
    input: Mutex<ChildStdin>,
    child: Mutex<Child>,
    _tree: ProcessTree,
    _temporary: Option<TempDir>,
    _runtime: TempDir,
}
static SESSIONS: Lazy<Mutex<HashMap<String, Arc<Session>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// 将绝对文件路径或单个命令名解析为语言服务器路径。命令名按 PATH 和常见工具安装目录查找。
/// Windows 额外尝试 exe、cmd、bat 后缀。带目录的相对路径或找不到的命令会返回错误。
pub(super) fn find_server(name: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(name.trim().trim_matches('"'));
    if path.is_absolute() {
        return if path.is_file() {
            Ok(path)
        } else {
            Err(format!("Language server not found: {}", path.display()))
        };
    }
    if path.components().count() != 1 {
        return Err("Use an absolute server path or a command on PATH".into());
    }
    let mut directories: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|paths| std::env::split_paths(&paths).collect())
        .unwrap_or_default();
    for variable in ["CARGO_HOME", "DOTNET_ROOT"] {
        if let Some(home) = std::env::var_os(variable) {
            directories.push(PathBuf::from(home).join("bin"));
        }
    }
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        directories.push(PathBuf::from(&home).join(".cargo/bin"));
        directories.push(PathBuf::from(home).join(".dotnet/tools"));
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        directories.push(PathBuf::from(appdata).join("npm"));
    }
    for directory in directories {
        let suffixes: &[&str] = if cfg!(windows) {
            &[".exe", ".cmd", ".bat", ""]
        } else {
            &[""]
        };
        for suffix in suffixes {
            let candidate = directory.join(format!("{}{suffix}", path.display()));
            if fs::metadata(&candidate).is_ok_and(|meta| meta.is_file() && meta.len() > 0) {
                return Ok(candidate);
            }
        }
    }
    Err(format!("Executable {name} is not installed or on PATH. Manage services in Settings → Language Services."))
}

/// 确定语言服务工作区。
fn workspace(file: &Path, language: &str) -> (PathBuf, bool) {
    let parent = file.parent().unwrap_or(file);
    find_workspace(parent, language, parent.ancestors())
}

/// 从近到远查找项目标志。找不到时使用文件所在目录，并标记为单文件模式。
fn find_workspace<'a>(
    parent: &Path,
    language: &str,
    directories: impl Iterator<Item = &'a Path>,
) -> (PathBuf, bool) {
    let markers: &[&str] = match language {
        "rust" => &["Cargo.toml", "rust-project.json"],
        "python" => &["pyproject.toml", "pyrightconfig.json", "setup.py"],
        "markdown" => &[".marksman.toml"],
        "java" => &[
            "pom.xml",
            "settings.gradle",
            "settings.gradle.kts",
            "build.gradle",
            "build.gradle.kts",
        ],
        "kotlin" => &[
            "pom.xml",
            "settings.gradle",
            "settings.gradle.kts",
            "build.gradle",
            "build.gradle.kts",
            "kls-classpath",
            "kls-classpath.sh",
            "kls-classpath.bat",
            "kls-classpath.cmd",
            "kotlinLspClasspath",
            "kotlinLspClasspath.sh",
            "kotlinLspClasspath.bat",
            "kotlinLspClasspath.cmd",
        ],
        "csharp" => &[],
        _ => &["package.json", "tsconfig.json", "jsconfig.json"],
    };
    for directory in directories {
        let dotnet = language == "csharp"
            && fs::read_dir(directory).is_ok_and(|entries| {
                entries.flatten().any(|entry| {
                    matches!(
                        entry.path().extension().and_then(|ext| ext.to_str()),
                        Some("csproj" | "sln" | "slnx")
                    )
                })
            });
        if dotnet
            || (language == "markdown" && directory.join(".git").exists())
            || markers
                .iter()
                .any(|marker| directory.join(marker).is_file())
        {
            return (directory.to_path_buf(), false);
        }
    }
    (parent.to_path_buf(), true)
}

/// 限定为无主机名的绝对文件 URI。在 URL 解析器折叠反斜杠、转义字符和路径前拒绝歧义输入。
fn local_file(uri: &str) -> Option<PathBuf> {
    let raw = uri.strip_prefix("file:///")?;
    if raw.len() > 32768
        || raw.starts_with('/')
        || raw.ends_with('/')
        || raw.contains(['\\', '#', '?', ' '])
        || raw.chars().any(char::is_control)
        || raw.split('%').skip(1).any(|part| {
            part.get(..2)
                .and_then(|hex| u8::from_str_radix(hex, 16).ok())
                .is_none_or(|byte| byte.is_ascii_control() || matches!(byte, b'/' | b'\\'))
        })
    {
        return None;
    }
    let url = tauri::Url::parse(uri).ok()?;
    // Windows 仅包含盘符的 URI 会使 url 在调试构建中触发绝对路径断言。
    if url.host().is_some() || (cfg!(windows) && url.path_segments()?.nth(1).is_none()) {
        return None;
    }
    let path = url.to_file_path().ok()?;
    path.to_str()?;
    Some(path)
}

/// 将文件路径编码为文档地址。
fn file_uri(path: &Path) -> Result<String, String> {
    tauri::Url::from_file_path(path)
        .map(|uri| uri.to_string())
        .map_err(|_| "Invalid document path".into())
}

/// 为 Kotlin 服务子进程选择兼容的 Java 环境。独立文件缺少全局类路径配置时，从服务随附的库生成临时解析器。
/// 调用方须持有返回的临时目录直至服务退出。项目模式或已有全局配置时返回 None。
pub(super) fn configure_kotlin(
    cmd: &mut Command,
    server: &Path,
    standalone: bool,
    cache: &Path,
) -> Result<Option<TempDir>, String> {
    let java = crate::script_runner::find_lsp_java(17, 21)?;
    if let Some(home) = java.parent().and_then(Path::parent) {
        cmd.env("JAVA_HOME", home);
    }
    if !standalone || kotlin_global_classpath().is_some() {
        return Ok(None);
    }
    configure_kotlin_classpath(cmd, server, cache).map(Some)
}

/// 写入 Kotlin 项目类路径配置。
fn configure_kotlin_classpath(
    cmd: &mut Command,
    server: &Path,
    cache: &Path,
) -> Result<TempDir, String> {
    let lib = server
        .parent()
        .and_then(Path::parent)
        .ok_or("Invalid Kotlin server path")?
        .join("lib");
    let mut jars: Vec<_> = fs::read_dir(&lib)
        .map_err(|error| format!("无法读取 Kotlin 服务标准库：{error}"))?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("");
            path.is_file()
                && name.ends_with(".jar")
                && !name.contains("-sources")
                && (name.starts_with("kotlin-stdlib-")
                    || name == "kotlin-stdlib.jar"
                    || name.starts_with("kotlin-script-runtime-")
                    || name.starts_with("annotations-"))
        })
        .collect();
    jars.sort();
    if !jars.iter().any(|path| {
        let name = path.file_name().unwrap().to_string_lossy();
        name == "kotlin-stdlib.jar"
            || name
                .strip_prefix("kotlin-stdlib-")
                .is_some_and(|suffix| suffix.starts_with(|c: char| c.is_ascii_digit()))
    }) {
        return Err("Kotlin 服务安装缺少配套标准库，请重新安装 Kotlin 插件。".into());
    }
    let classpath = jars
        .iter()
        .map(|path| path.to_string_lossy())
        .collect::<Vec<_>>()
        .join(if cfg!(windows) { ";" } else { ":" });
    let directory = tempfile::Builder::new()
        .prefix("kotlin-classpath-")
        .tempdir_in(cache)
        .map_err(|error| error.to_string())?;
    let directory_path = crate::language_plugins::normal_path(
        directory
            .path()
            .canonicalize()
            .map_err(|error| error.to_string())?,
    );
    let resolver = directory_path.join("kotlin-language-server");
    fs::create_dir(&resolver).map_err(|error| error.to_string())?;
    #[cfg(windows)]
    fs::write(resolver.join("classpath.bat"), "@echo off\r\nsetlocal DisableDelayedExpansion\r\nchcp 65001 >nul\r\n<nul set /p \"=%MOKIDOWN_KOTLIN_CLASSPATH%\"\r\nexit /b 0\r\n").map_err(|error| error.to_string())?;
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt;
        let script = resolver.join("classpath.sh");
        fs::write(
            &script,
            "#!/bin/sh\nprintf '%s' \"$MOKIDOWN_KOTLIN_CLASSPATH\"\n",
        )
        .map_err(|error| error.to_string())?;
        fs::set_permissions(&script, fs::Permissions::from_mode(0o700))
            .map_err(|error| error.to_string())?;
    }
    cmd.env("XDG_CONFIG_HOME", directory_path)
        .env("MOKIDOWN_KOTLIN_CLASSPATH", classpath);
    Ok(directory)
}

/// 查找 Kotlin 全局依赖路径。
fn kotlin_global_classpath() -> Option<PathBuf> {
    let root = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .map(|home| PathBuf::from(home).join(".config"))
        })?;
    for name in ["kotlin-language-server", "KotlinLanguageServer"] {
        let suffixes: &[&str] = if cfg!(windows) {
            &["bat", "cmd", "ps1"]
        } else {
            &["", "sh", "bash"]
        };
        for suffix in suffixes {
            let path = root.join(name).join(if suffix.is_empty() {
                "classpath".into()
            } else {
                format!("classpath.{suffix}")
            });
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

/// 从插件配置生成当前文档的初始化选项，原清单不变。
/// TypeScript 使用插件随附的 tsserver。Rust 查询工具链的系统根目录，独立文件缺少项目配置时还需 rust-src。
/// 缺少所需工具、服务文件或标准库源码时返回错误。
pub(super) fn server_options(
    plugin: &crate::language_plugins::InstalledPlugin,
    file: &Path,
    standalone: bool,
) -> Result<Value, String> {
    let mut options = plugin.manifest.configuration.clone();
    if !options.is_object() {
        options = json!({});
    }
    if plugin.manifest.id == "mde.typescript" {
        let tsserver = Path::new(&plugin.command)
            .parent()
            .and_then(Path::parent)
            .ok_or("Invalid TypeScript installation")?
            .join("typescript")
            .join("lib")
            .join("tsserver.js");
        if !tsserver.is_file() {
            return Err("TypeScript 服务缺少兼容的 tsserver，请卸载后重新安装 JavaScript & TypeScript 插件。".into());
        }
        // TSLS 按系统分隔符反推包目录，Windows 混合斜杠会导致回退到错误版本。
        let tsserver: PathBuf = tsserver.components().collect();
        if !options["tsserver"].is_object() {
            options["tsserver"] = json!({});
        }
        options["tsserver"]["path"] = json!(crate::language_plugins::normal_path(tsserver));
        // 首次 QuickInfo 也交给语义服务，避免项目加载期间先返回不含类型信息的 any。
        if options["tsserver"].get("useSyntaxServer").is_none() {
            options["tsserver"]["useSyntaxServer"] = json!("never");
        }
    }
    if plugin.manifest.id == "mde.rust" {
        let (rustc, _) = crate::script_runner::find_runtime("rust", None)?;
        let output = command(&rustc)
            .args(["--print", "sysroot"])
            .output()
            .map_err(|error| error.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).into_owned());
        }
        let sysroot = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if options.get("checkOnSave").is_none() {
            options["checkOnSave"] = json!(!standalone);
        }
        options["files"] = json!({"watcher":"server"});
        if standalone && options.get("linkedProjects").is_none() {
            let sysroot_src = Path::new(&sysroot).join("lib/rustlib/src/rust/library");
            if !sysroot_src.join("core/src/lib.rs").is_file() {
                return Err("独立 Rust 文件的语言服务需要 rust-src，请运行 rustup component add rust-src 后重启服务。".into());
            }
            options["linkedProjects"] = json!([{"sysroot":sysroot,"sysroot_src":sysroot_src,"crates":[{
                "root_module":file,"edition":"2021","deps":[],"cfg":[],"is_workspace_member":true
            }]}]);
        }
    }
    Ok(options)
}

/// 将 JSON 编码为一帧 LSP 消息，按 UTF-8 字节数写入长度头和正文并刷新输出流。
/// 正文超过 16 MiB 时在写入前返回错误，底层写入及刷新失败也会报告给调用方。
pub(super) fn write_message(output: &mut impl Write, message: &Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(message).map_err(|error| error.to_string())?;
    if bytes.len() > MAX_MESSAGE {
        return Err("LSP message exceeds 16 MB".into());
    }
    write!(output, "Content-Length: {}\r\n\r\n", bytes.len()).map_err(|error| error.to_string())?;
    output
        .write_all(&bytes)
        .and_then(|_| output.flush())
        .map_err(|error| error.to_string())
}

/// 从缓冲输入流读取一帧 LSP 消息，仅在新帧开始前遇到流结束时返回 None。
/// 头部上限为 8 KiB，正文上限为 16 MiB。长度头缺失、重复或无效，消息截断及 JSON 解析失败都会返回错误。
pub(super) fn read_message(input: &mut impl BufRead) -> Result<Option<Value>, String> {
    let mut length = None;
    let mut header_size = 0;
    loop {
        let mut line = String::new();
        let count = (&mut *input)
            .take(8193)
            .read_line(&mut line)
            .map_err(|error| error.to_string())?;
        if count == 0 {
            return if header_size == 0 {
                Ok(None)
            } else {
                Err("Truncated LSP header".into())
            };
        }
        header_size += count;
        if header_size > 8192 {
            return Err("LSP header too large".into());
        }
        if line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("Content-Length") {
                if length.is_some() {
                    return Err("Duplicate Content-Length".into());
                }
                length = Some(
                    value
                        .trim()
                        .parse::<usize>()
                        .map_err(|_| "Invalid Content-Length")?,
                );
            }
        }
    }
    let length = length
        .filter(|length| *length <= MAX_MESSAGE)
        .ok_or("Invalid LSP message size")?;
    let mut bytes = vec![0; length];
    input
        .read_exact(&mut bytes)
        .map_err(|error| error.to_string())?;
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|error| error.to_string())
}

/// 向前端转交语言服务事件。
fn emit(app: &AppHandle, id: &str, kind: &str, message: Value) {
    let _ = app.emit(
        "lsp-message",
        json!({ "sessionId": id, "kind": kind, "message": message }),
    );
}

/// 在桌面端为指定语言插件启动独立的服务进程，返回文档和工作区 URI、进程标识及初始化信息。
/// 会话标识须非空且不超过 80 字节，源码不超过 16 MiB。最多同时保留 8 个会话，拒绝重复标识。
/// 没有可用本地文档路径时创建临时文档。进程消息、日志和退出状态通过 lsp-message 事件回传。
#[tauri::command]
pub async fn start_lsp(app: AppHandle, request: StartRequest) -> Result<Started, String> {
    tauri::async_runtime::spawn_blocking(move || start(&app, request))
        .await
        .map_err(|error| error.to_string())?
}
/// 调试实例使用与插件、索引一致的隔离目录。
fn session_cache(_app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(all(windows, debug_assertions))]
    let cache = crate::development_cache_dir().join("lsp");
    #[cfg(not(all(windows, debug_assertions)))]
    let cache = _app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("lsp");
    fs::create_dir_all(&cache).map_err(|error| format!("LSP cache: {error}"))?;
    Ok(cache)
}

/// JDT LS 首次启动会写入框架缓存及锁。只复制平台配置模板，避免改写安装目录或复用旧锁。
fn configure_jdt(args: &mut [String], runtime: &Path) -> Result<(), String> {
    let Some(index) = args.iter().position(|arg| arg == "-configuration") else {
        return Ok(());
    };
    let template = args
        .get_mut(index + 1)
        .ok_or("Missing JDT LS configuration")?;
    let config = runtime.join("config");
    fs::create_dir(&config).map_err(|error| format!("JDT LS cache: {error}"))?;
    fs::copy(
        Path::new(template).join("config.ini"),
        config.join("config.ini"),
    )
    .map_err(|error| format!("JDT LS config.ini: {error}"))?;
    *template = config.to_string_lossy().into_owned();
    Ok(())
}

/// 开发命令从 vcvars 继承的 Platform=x64 会覆盖 MSBuild 项目的默认平台，
/// 让 Roslyn 在错误的中间目录解析框架引用。仅在 C# 子进程中交还平台选择权。
fn language_server_command(server: &Path, language: &str) -> Command {
    let mut cmd = command(server);
    if cfg!(windows) && language == "csharp" {
        cmd.env_remove("Platform");
    }
    cmd
}

/// 让 Roslyn 使用会话内的 XAML 缓存。旧的构建缓存可能让设计时编译漏掉生成的分部类。
fn configure_wpf_design_time(cmd: &mut Command, runtime: &Path) -> Result<(), String> {
    const HOOK: &str = "CustomAfterMicrosoftCSharpTargets";
    if std::env::var_os(HOOK).is_some_and(|value| !value.is_empty()) {
        return Ok(());
    }
    let targets = runtime.join("MokiDown.DesignTime.targets");
    fs::write(&targets, include_str!("lsp/wpf_design_time.targets"))
        .map_err(|error| format!("WPF design-time targets: {error}"))?;
    cmd.env(HOOK, targets);
    Ok(())
}

/// 准备工作区并启动语言服务会话。
fn start(app: &AppHandle, request: StartRequest) -> Result<Started, String> {
    if cfg!(target_os = "android") {
        return Err("Local LSP is available on desktop only".into());
    }
    if request.session_id.is_empty()
        || request.session_id.len() > 80
        || request.source.len() > MAX_MESSAGE
    {
        return Err("Invalid LSP request".into());
    }
    let lifecycle = crate::language_plugins::lifecycle(&request.plugin_id)?;
    let _lifecycle = lifecycle.lock().unwrap();
    let plugin = crate::language_plugins::resolve(app, &request.plugin_id, &request.language)?;
    let server = find_server(
        request
            .command
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .unwrap_or(&plugin.command),
    )?;
    let cache = session_cache(app)?;
    let mut temporary = None;
    let local = request
        .file_path
        .as_deref()
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && path.parent().is_some_and(Path::is_dir));
    let file = if let Some(file) = local {
        file
    } else {
        let directory = tempfile::Builder::new()
            .prefix("document-")
            .tempdir_in(&cache)
            .map_err(|error| error.to_string())?;
        let name = Path::new(&request.file_name)
            .file_name()
            .unwrap_or(std::ffi::OsStr::new("document.txt"));
        let file = directory.path().join(name);
        fs::write(&file, &request.source).map_err(|error| error.to_string())?;
        temporary = Some(directory);
        file
    };
    let (mut root, standalone) = workspace(&file, &request.language);
    let mut file = file;
    if request.language == "csharp" && standalone {
        let directory = tempfile::Builder::new()
            .prefix("csharp-")
            .tempdir_in(&cache)
            .map_err(|error| error.to_string())?;
        root = directory.path().to_path_buf();
        file = root.join("Program.cs");
        fs::write(&file, &request.source).map_err(|error| error.to_string())?;
        let framework = crate::script_runner::lsp_dotnet_framework()?;
        fs::write(root.join("Run.csproj"), format!("<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>{framework}</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup></Project>"))
            .map_err(|error| error.to_string())?;
        temporary = Some(directory);
    }
    let initialization_options = server_options(&plugin, &file, standalone)?;
    let mut cmd = language_server_command(&server, &request.language);
    let runtime = crate::language_plugins::tool_runtime(&mut cmd, &cache)?;
    if cfg!(windows) && plugin.manifest.id == "mde.csharp" && !standalone {
        configure_wpf_design_time(&mut cmd, runtime.path())?;
    }
    let mut args = request.args.unwrap_or(plugin.args);
    let jdt = plugin.manifest.install.kind == "jdtls";
    if jdt {
        configure_jdt(&mut args, runtime.path())?;
        cmd.args([
            "-Dfile.encoding=UTF-8",
            "-Dstdout.encoding=UTF-8",
            "-Dstderr.encoding=UTF-8",
        ]);
    }
    cmd.args(args);
    if jdt {
        cmd.arg("-data").arg(runtime.path().join("workspace"));
    }
    let kotlin_metadata = if plugin.manifest.id == "mde.kotlin" {
        configure_kotlin(&mut cmd, &server, standalone, &cache)?
    } else if request.language == "kotlin" {
        let java = crate::script_runner::find_lsp_java(17, 21)?;
        if let Some(home) = java.parent().and_then(Path::parent) {
            cmd.env("JAVA_HOME", home);
        }
        None
    } else {
        None
    };
    spawn(
        app,
        &request.session_id,
        &request.plugin_id,
        &request.language,
        cmd,
        &file,
        &root,
        standalone,
        temporary,
        kotlin_metadata,
        runtime,
    )
    .map(|mut started| {
        started.initialization_options = initialization_options;
        started
    })
}

/// 创建语言服务子进程。
#[allow(clippy::too_many_arguments)]
fn spawn(
    app: &AppHandle,
    id: &str,
    plugin_id: &str,
    language: &str,
    mut cmd: std::process::Command,
    file: &Path,
    root: &Path,
    standalone: bool,
    temporary: Option<TempDir>,
    metadata: Option<TempDir>,
    runtime: TempDir,
) -> Result<Started, String> {
    let result_uri = file_uri(file)?;
    let root_uri = file_uri(root)?;
    let mut registry = SESSIONS.lock().unwrap();
    if registry.len() >= 8 || registry.contains_key(id) {
        return Err("Too many LSP sessions or duplicate session ID".into());
    }
    let plugin = crate::language_plugins::resolve(app, plugin_id, language)?;
    cmd.current_dir(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|error| format!("Unable to start language server: {error}"))?;
    let tree = match ProcessTree::attach(&child) {
        Ok(tree) => tree,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("LSP process tree: {error}"));
        }
    };
    let pid = child.id();
    let output = child.stdout.take().ok_or("Missing LSP stdout")?;
    let errors = child.stderr.take().ok_or("Missing LSP stderr")?;
    let session = Arc::new(Session {
        plugin_id: plugin_id.to_string(),
        workspace_root: crate::language_plugins::normal_path(root.to_path_buf()),
        extensions: plugin.manifest.extensions.into_keys().collect(),
        input: Mutex::new(child.stdin.take().ok_or("Missing LSP stdin")?),
        child: Mutex::new(child),
        _tree: tree,
        _temporary: temporary,
        _runtime: runtime,
    });
    registry.insert(id.to_string(), session.clone());
    drop(registry);
    let reader_app = app.clone();
    let reader_id = id.to_string();
    thread::spawn(move || {
        let mut reader = BufReader::new(output);
        loop {
            match read_message(&mut reader) {
                Ok(Some(message)) => emit(&reader_app, &reader_id, "message", message),
                Ok(None) => break,
                Err(error) => {
                    emit(&reader_app, &reader_id, "error", json!(error));
                    break;
                }
            }
        }
        stop_lsp(reader_id.clone());
    });
    let errors_app = app.clone();
    let errors_id = id.to_string();
    thread::spawn(move || {
        // 按块读取日志，避免服务长时间不输出换行时持续占用内存。
        let mut errors = errors;
        let mut buffer = [0; 4096];
        while let Ok(count) = errors.read(&mut buffer) {
            if count == 0 {
                break;
            }
            emit(
                &errors_app,
                &errors_id,
                "log",
                json!(String::from_utf8_lossy(&buffer[..count])),
            );
        }
    });
    let monitor_app = app.clone();
    let monitor_id = id.to_string();
    thread::spawn(move || {
        let _metadata = metadata;
        loop {
            let status = session.child.lock().unwrap().try_wait();
            match status {
                Ok(None) => thread::sleep(Duration::from_millis(100)),
                result => {
                    SESSIONS.lock().unwrap().remove(&monitor_id);
                    emit(
                        &monitor_app,
                        &monitor_id,
                        "exit",
                        json!(result.ok().flatten().and_then(|status| status.code())),
                    );
                    break;
                }
            }
        }
    });
    Ok(Started {
        uri: result_uri,
        root_uri,
        file_path: file.to_string_lossy().into_owned(),
        process_id: pid,
        standalone,
        initialization_options: json!({}),
    })
}

/// 只在取出当前会话时持有注册表锁，文件检查和管道写入不阻塞其他语言服务。
fn active_session(session_id: &str) -> Result<Arc<Session>, String> {
    SESSIONS
        .lock()
        .unwrap()
        .get(session_id)
        .cloned()
        .ok_or_else(|| "LSP session has stopped".into())
}

/// 把一条 JSON 消息写入指定会话的标准输入。同一会话的写入互斥，成功仅表示已写入，协议响应另由事件回传。
/// 会话已停止、消息超限或管道写入失败时返回错误。
#[tauri::command]
pub async fn send_lsp(session_id: String, message: Value) -> Result<(), String> {
    let session = active_session(&session_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        write_message(&mut *session.input.lock().unwrap(), &message)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 仅为当前会话提取定义位置附近的源码。文件已移动或会话已结束时保留原始悬停。
#[tauri::command]
pub async fn lsp_definition_source(
    session_id: String,
    uri: String,
    line: u32,
) -> Option<Vec<String>> {
    let session = active_session(&session_id).ok()?;
    tauri::async_runtime::spawn_blocking(move || {
        definition_source::excerpt(&session.workspace_root, &session.extensions, &uri, line)
    })
    .await
    .ok()?
}

/// 将漏索引的本地文档批量通知给当前 Marksman 进程，保留由服务自行判断和更新的诊断。
/// 仅在后台线程检查工作区内的有效目标，不向前端返回任何文件内容。
#[tauri::command]
pub async fn lsp_index_markdown_links(session_id: String, uris: Vec<String>) -> Result<(), String> {
    let session = active_session(&session_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(message) =
            markdown_links::notification(&session.plugin_id, &session.workspace_root, &uris)?
        {
            write_message(&mut *session.input.lock().unwrap(), &message)?;
        }
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 移除指定会话，终止进程树并等待服务主进程退出。已停止或未知的会话标识直接忽略。
#[tauri::command]
pub fn stop_lsp(session_id: String) {
    if let Some(session) = SESSIONS.lock().unwrap().remove(&session_id) {
        // 先终止作业或进程组，连同语言服务器启动的子进程一起清理。
        session._tree.terminate();
        let mut child = session.child.lock().unwrap();
        let _ = child.kill();
        let _ = child.wait();
    }
}
/// 按当前登记的会话标识逐个停止本地语言服务，供应用退出时释放资源。
pub fn stop_all() {
    let ids: Vec<_> = SESSIONS.lock().unwrap().keys().cloned().collect();
    for id in ids {
        stop_lsp(id);
    }
}

/// 停止指定插件当前登记的全部会话，保留其他插件的进程。停用或卸载时调用方应持有该插件的生命周期锁。
pub(super) fn stop_plugin(plugin_id: &str) {
    let ids: Vec<_> = SESSIONS
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, session)| session.plugin_id == plugin_id)
        .map(|(id, _)| id.clone())
        .collect();
    for id in ids {
        stop_lsp(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    /// 不向 Roslyn 传递宿主的编译平台，其他语言的工具链环境保持原样。
    #[test]
    fn csharp_uses_the_project_platform() {
        let removes_platform = |language| {
            language_server_command(Path::new("server"), language)
                .get_envs()
                .any(|(name, value)| name == "Platform" && value.is_none())
        };
        assert_eq!(removes_platform("csharp"), cfg!(windows));
        assert!(!removes_platform("rust"));
    }

    /// 用真实 WPF SDK 验证生成的分部类进入编译项，且其他中间文件仍使用项目路径。
    #[cfg(windows)]
    #[test]
    #[ignore = "需要 Windows 上的 .NET 10 SDK 和 WPF 引用包"]
    fn wpf_design_time_includes_xaml_members() {
        let project = tempfile::tempdir().unwrap();
        let runtime = tempfile::tempdir().unwrap();
        fs::write(
            project.path().join("Sample.csproj"),
            r#"<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>
                <TargetFramework>net10.0-windows</TargetFramework><UseWPF>true</UseWPF>
            </PropertyGroup></Project>"#,
        )
        .unwrap();
        fs::write(
            project.path().join("MainWindow.xaml"),
            r#"<Window x:Class="Sample.MainWindow"
                xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
                xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
                <Grid x:Name="ViewerSurface" /></Window>"#,
        )
        .unwrap();
        let mut cmd = language_server_command(Path::new("dotnet"), "csharp");
        configure_wpf_design_time(&mut cmd, runtime.path()).unwrap();
        let output = cmd
            .current_dir(project.path())
            .args([
                "msbuild",
                "Sample.csproj",
                "-restore",
                "-p:RestoreSources=.",
                "-p:NuGetAudit=false",
                "-t:Compile",
                "-p:DesignTimeBuild=true",
                "-p:SkipCompilerExecution=true",
                "-p:ProvideCommandLineArgs=true",
                "-getProperty:IntermediateOutputPath",
                "-getItem:Compile",
                "-nologo",
            ])
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        let result: Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(
            result["Properties"]["IntermediateOutputPath"],
            r"obj\Debug\net10.0-windows\"
        );
        let generated = result["Items"]["Compile"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|item| item["FullPath"].as_str().map(Path::new))
            .find(|path| path.ends_with("MainWindow.g.cs"))
            .unwrap();
        assert!(generated.starts_with(runtime.path()));
        let source = fs::read_to_string(generated).unwrap();
        assert!(source.contains("InitializeComponent()"));
        assert!(source.contains("ViewerSurface"));
    }

    /// Java 会话只使用安装包中的配置模板，不能复用原目录下的锁或写回安装目录。
    #[test]
    fn jdt_uses_private_configuration() {
        let source = tempfile::tempdir().unwrap();
        let runtime = tempfile::tempdir().unwrap();
        fs::write(source.path().join("config.ini"), b"test").unwrap();
        fs::write(source.path().join(".lock"), b"locked").unwrap();
        let mut args = vec![
            "-configuration".to_owned(),
            source.path().to_string_lossy().into_owned(),
        ];
        configure_jdt(&mut args, runtime.path()).unwrap();
        let config = Path::new(&args[1]);
        assert!(config.starts_with(runtime.path()));
        assert_eq!(fs::read(config.join("config.ini")).unwrap(), b"test");
        assert!(!config.join(".lock").exists());
    }

    /// 即使安装记录使用正斜杠也要传递系统原生路径，并尊重插件显式设置。
    #[test]
    fn typescript_uses_native_sdk_path_and_semantic_hover() {
        let temp = tempfile::tempdir().unwrap();
        let modules = temp.path().join("node_modules");
        let sdk = modules.join("typescript").join("lib").join("tsserver.js");
        fs::create_dir_all(sdk.parent().unwrap()).unwrap();
        fs::write(&sdk, "").unwrap();
        let mut plugin: crate::language_plugins::InstalledPlugin = serde_json::from_value(json!({
            "manifest": {
                "id":"mde.typescript", "name":"TypeScript", "publisher":"test",
                "description":"", "version":"1", "languages":["typescript"],
                "install":{"kind":"npm"}, "configuration":{"tsserver":{"logVerbosity":"off"}}
            },
            "enabled":true, "installedVersion":"1", "args":[],
            "command":modules.join(".bin/typescript-language-server").to_string_lossy().replace('\\', "/")
        })).unwrap();
        let options = server_options(&plugin, &temp.path().join("test.ts"), false).unwrap();
        assert_eq!(
            options["tsserver"]["path"],
            json!(crate::language_plugins::normal_path(sdk))
        );
        assert_eq!(options["tsserver"]["useSyntaxServer"], "never");
        assert_eq!(options["tsserver"]["logVerbosity"], "off");
        plugin.manifest.configuration["tsserver"]["useSyntaxServer"] = json!("auto");
        let custom = server_options(&plugin, &temp.path().join("test.ts"), false).unwrap();
        assert_eq!(custom["tsserver"]["useSyntaxServer"], "auto");
    }
    /// 验证协议长度使用 UTF-8 字节数且支持连续消息。
    #[test]
    fn framing_uses_utf8_bytes_and_handles_multiple_messages() {
        let message = json!({"jsonrpc":"2.0", "method":"test", "params":"中文🦀"});
        let mut bytes = vec![];
        write_message(&mut bytes, &message).unwrap();
        write_message(&mut bytes, &json!({"id": 1, "result": null})).unwrap();
        let mut input = Cursor::new(bytes);
        assert_eq!(read_message(&mut input).unwrap(), Some(message));
        assert_eq!(read_message(&mut input).unwrap().unwrap()["id"], 1);
        assert!(read_message(&mut input).unwrap().is_none());
    }
    /// 验证拒绝无效帧和过大帧。
    #[test]
    fn rejects_invalid_or_unbounded_frames() {
        for bytes in [
            b"Content-Length: 999999999\r\n\r\n".as_slice(),
            b"Content-Length: 3\r\n\r\n{}",
            b"Content-Length: -1\r\n\r\n",
            b"X: 1\r\n\r\n",
            b"Content-Length: 2\r\nContent-Length: 2\r\n\r\n{}",
        ] {
            assert!(read_message(&mut Cursor::new(bytes)).is_err());
        }
    }
    /// 验证项目根目录与独立文件识别。
    #[test]
    fn discovers_project_root_and_detached_files() {
        let directory = tempfile::tempdir().unwrap();
        fs::create_dir(directory.path().join("src")).unwrap();
        let file = directory.path().join("src/main.rs");
        assert!(workspace(&file, "rust").1);
        fs::write(directory.path().join("Cargo.toml"), "").unwrap();
        assert_eq!(
            workspace(&file, "rust"),
            (directory.path().to_path_buf(), false)
        );
        assert!(file_uri(&file).unwrap().starts_with("file:///"));
    }
    /// 验证按 Marksman 配置或 Git 根确定工作区。
    #[test]
    fn markdown_workspace_uses_marksman_config_or_git_root() {
        let directory = tempfile::tempdir().unwrap();
        fs::create_dir_all(directory.path().join("notes/sub")).unwrap();
        let file = directory.path().join("notes/sub/readme.md");
        // 临时目录可能位于仓库内。隔离测试的搜索范围，确保单文件用例没有
        // 外部 .git 标志。下方两个用例仍走完整的工作区发现路径。
        let parent = file.parent().unwrap();
        let ancestors = parent
            .ancestors()
            .take_while(|path| path.starts_with(directory.path()));
        assert_eq!(
            find_workspace(parent, "markdown", ancestors),
            (parent.to_path_buf(), true)
        );
        fs::write(directory.path().join(".git"), "gitdir: /worktrees/example").unwrap();
        assert_eq!(
            workspace(&file, "markdown"),
            (directory.path().to_path_buf(), false)
        );
        fs::write(directory.path().join("notes/.marksman.toml"), "").unwrap();
        assert_eq!(
            workspace(&file, "markdown"),
            (directory.path().join("notes"), false)
        );
    }
    /// 验证标准库版本匹配并转义路径。
    #[test]
    fn kotlin_classpath_contains_matching_stdlib_and_quotes_paths() {
        let directory = tempfile::tempdir().unwrap();
        let root = crate::language_plugins::normal_path(directory.path().canonicalize().unwrap());
        let server_root = root.join("中文 & (Kotlin) %variable%! server");
        fs::create_dir_all(server_root.join("bin")).unwrap();
        fs::create_dir(server_root.join("lib")).unwrap();
        for name in [
            "kotlin-stdlib-2.1.0.jar",
            "kotlin-stdlib-jdk8-2.1.0.jar",
            "kotlin-script-runtime-2.1.0.jar",
            "annotations-13.0.jar",
            "kotlin-compiler-2.1.0.jar",
            "kotlin-stdlib-2.1.0-sources.jar",
        ] {
            fs::write(server_root.join("lib").join(name), "test jar").unwrap();
        }
        let mut cmd = command("java");
        let private = configure_kotlin_classpath(
            &mut cmd,
            &server_root.join("bin/kotlin-language-server.bat"),
            &root,
        )
        .unwrap();
        let environment: HashMap<_, _> = cmd
            .get_envs()
            .filter_map(|(key, value)| {
                value.map(|value| (key.to_os_string(), value.to_os_string()))
            })
            .collect();
        let expected = environment
            .get(std::ffi::OsStr::new("MOKIDOWN_KOTLIN_CLASSPATH"))
            .unwrap()
            .to_string_lossy()
            .into_owned();
        assert!(expected.contains("kotlin-stdlib-2.1.0.jar"));
        assert!(!expected.contains("kotlin-compiler"));
        assert!(!expected.contains("sources.jar"));
        let resolver = private
            .path()
            .join("kotlin-language-server")
            .join(if cfg!(windows) {
                "classpath.bat"
            } else {
                "classpath.sh"
            });
        let output = command(resolver).envs(environment).output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(String::from_utf8(output.stdout).unwrap(), expected);
        let private_path = private.path().to_path_buf();
        drop(private);
        assert!(!private_path.exists());
    }
    /// 验证自定义类路径可标记 Kotlin 项目。
    #[test]
    fn kotlin_custom_classpath_is_a_project_marker() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("nested/main.kt");
        fs::create_dir(directory.path().join("nested")).unwrap();
        fs::write(directory.path().join("kls-classpath.bat"), "@echo off").unwrap();
        assert_eq!(
            workspace(&file, "kotlin"),
            (directory.path().to_path_buf(), false)
        );
    }
}
