#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Emitter, Manager};

#[cfg(not(windows))]
mod unix_install;

const PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/payload"));

#[derive(Clone)]
struct InstallState {
    #[cfg(windows)]
    work_dir: PathBuf,
    running: Arc<AtomicBool>,
    installed: Arc<Mutex<Option<PathBuf>>>,
}

#[derive(Clone, serde::Serialize)]
struct Progress {
    stage: String,
    percent: u8,
}

/// 安装界面初始化时使用的更新标记和建议安装目录。
#[derive(Clone, serde::Serialize)]
struct StartupInfo {
    update: bool,
    directory: String,
}

/// 将安装状态发送给前端。
fn emit(app: &tauri::AppHandle, stage: &str, percent: u8) {
    let _ = app.emit(
        "install-progress",
        Progress {
            stage: stage.into(),
            percent,
        },
    );
}

/// 定位当前用户的数据目录。
fn local_data_directory() -> Option<PathBuf> {
    dirs::data_local_dir()
        .or_else(|| std::env::var_os("LOCALAPPDATA").map(PathBuf::from))
        .filter(|path| path.is_absolute())
}

/// 生成默认安装位置。
fn default_directory() -> Option<PathBuf> {
    #[cfg(windows)]
    return local_data_directory().map(|path| path.join("mokidown"));
    #[cfg(target_os = "macos")]
    return dirs::home_dir().map(|path| path.join("Applications"));
    #[cfg(target_os = "linux")]
    return local_data_directory().map(|path| path.join("mokidown"));
}

/// 逐个试写候选目录，避免安装开始后才发现临时目录不可用。
fn installer_workspace() -> Result<tempfile::TempDir, String> {
    let system_temp = std::env::temp_dir();
    let roots = [
        local_data_directory().map(|path| path.join("com.mokidown.installer").join("work")),
        std::env::var_os("TEMP")
            .map(PathBuf::from)
            .filter(|path| path != &system_temp),
        Some(system_temp),
        // 即使 AppData 和 TEMP 都被重定向，用户主目录也可能仍可写。
        dirs::home_dir().map(|path| path.join(".mokidown").join("installer")),
    ];
    let mut errors = Vec::new();
    for root in roots
        .into_iter()
        .flatten()
        .filter(|path| path.is_absolute())
    {
        let workspace = (|| {
            std::fs::create_dir_all(&root)?;
            let workspace = tempfile::Builder::new()
                .prefix("mokidown-setup-")
                .tempdir_in(&root)?;
            tempfile::NamedTempFile::new_in(workspace.path())?.close()?;
            Ok::<_, std::io::Error>(workspace)
        })();
        match workspace {
            Ok(workspace) => return Ok(workspace),
            Err(error) => errors.push(format!("{}\n{error}", root.display())),
        }
    }
    if errors.is_empty() {
        return Err("无法找到当前用户的缓存目录。".into());
    }
    Err(format!(
        "无法创建可写的安装缓存。已尝试以下目录：\n\n{}",
        errors.join("\n\n")
    ))
}

/// 将内嵌安装载荷暂存到磁盘。
#[cfg(windows)]
fn stage_payload(root: &Path) -> Result<tempfile::TempDir, String> {
    let payload = installer_payload()?;
    let stage = tempfile::Builder::new()
        .prefix("payload-")
        .tempdir_in(root)
        .map_err(|error| format!("无法创建安装缓存：{error}"))?;
    std::fs::write(stage.path().join("setup.exe"), payload)
        .map_err(|error| format!("无法解包安装文件：{error}"))?;
    Ok(stage)
}

/// 获取当前安装器携带的载荷。
fn installer_payload() -> Result<&'static [u8], String> {
    if PAYLOAD.is_empty() {
        return Err("当前开发构建未包含安装文件，请运行 npm run installer:bundle".into());
    }
    Ok(PAYLOAD)
}

/// 构造静默安装命令行。
#[cfg(windows)]
fn silent_payload_command(stage: &tempfile::TempDir) -> Command {
    let mut command = Command::new(stage.path().join("setup.exe"));
    // 仅为 NSIS 子进程指定插件解压目录，随后启动编辑器时仍沿用原环境。
    command
        .arg("/S")
        .env("TEMP", stage.path())
        .env("TMP", stage.path());
    command
}

/// 探测 WebView2 运行环境。
#[cfg(windows)]
fn webview2_available() -> std::io::Result<bool> {
    use std::io::ErrorKind;
    use winreg::{
        enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY},
        RegKey,
    };
    let key = r"Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    let mut probe_error = None;
    for (hive, flags) in [
        (HKEY_CURRENT_USER, KEY_READ),
        (HKEY_LOCAL_MACHINE, KEY_READ | KEY_WOW64_32KEY),
    ] {
        match RegKey::predef(hive)
            .open_subkey_with_flags(key, flags)
            .and_then(|key| key.get_value::<String, _>("pv"))
        {
            Ok(version)
                if version
                    .split('.')
                    .any(|part| part.parse::<u32>().is_ok_and(|n| n > 0)) =>
            {
                return Ok(true);
            }
            Err(error) if error.kind() != ErrorKind::NotFound => probe_error = Some(error),
            _ => {}
        }
    }
    probe_error.map_or(Ok(false), Err)
}

/// 调用随包提供的安装程序。
#[cfg(windows)]
fn run_embedded_installer(root: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let stage = stage_payload(root)?;
    let update = is_update_launch();
    let mut installer = if update {
        silent_payload_command(&stage)
    } else {
        Command::new(stage.path().join("setup.exe"))
    };
    let update_target = if update {
        let folder = updater_directory()
            .or_else(default_directory)
            .ok_or("无法读取当前用户的安装目录")?;
        let folder = validate_directory(&folder.to_string_lossy())?;
        check_install_directory(&folder)?;
        installer
            .arg("/UPDATE")
            .raw_arg(format!("/D={}", folder.display()));
        Some(folder.join("mokidown.exe"))
    } else {
        None
    };
    let status = installer
        .status()
        .map_err(|error| format!("无法启动安装程序：{error}"))?;
    if !status.success() {
        return Err(format!(
            "安装程序已退出（代码 {}）。",
            status.code().unwrap_or(-1)
        ));
    }
    if let Some(app) = update_target {
        Command::new(app)
            .arg("--moki-after-update")
            .spawn()
            .map_err(|error| format!("无法启动 MokiDown：{error}"))?;
    }
    Ok(())
}

/// 在界面无法启动时显示系统错误。
fn show_startup_error(error: &str) {
    eprintln!("MokiDown Setup: {error}");
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(
                hwnd: *mut std::ffi::c_void,
                message: *const u16,
                title: *const u16,
                flags: u32,
            ) -> i32;
        }
        let title: Vec<_> = "MokiDown 安装".encode_utf16().chain([0]).collect();
        let message: Vec<_> = format!("无法启动安装程序。\n\n{error}")
            .encode_utf16()
            .chain([0])
            .collect();
        unsafe {
            MessageBoxW(std::ptr::null_mut(), message.as_ptr(), title.as_ptr(), 0x10);
        }
    }
}

/// 检查进程完整性级别是否过低。
#[cfg(windows)]
fn is_low_integrity_process() -> bool {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::{
        Security::{
            GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TokenIntegrityLevel,
            SECURITY_MAX_SID_SIZE, TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
        },
        System::{
            SystemServices::SECURITY_MANDATORY_MEDIUM_RID,
            Threading::{GetCurrentProcess, OpenProcessToken},
        },
    };

    #[repr(C)]
    struct IntegrityInfo {
        label: TOKEN_MANDATORY_LABEL,
        sid: [u8; SECURITY_MAX_SID_SIZE as usize],
    }

    unsafe {
        let mut token = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }
        let token = OwnedHandle::from_raw_handle(token);
        let mut integrity: IntegrityInfo = std::mem::zeroed();
        let mut written = 0;
        if GetTokenInformation(
            token.as_raw_handle(),
            TokenIntegrityLevel,
            (&mut integrity as *mut IntegrityInfo).cast(),
            std::mem::size_of::<IntegrityInfo>() as u32,
            &mut written,
        ) == 0
        {
            return false;
        }
        let sid = integrity.label.Label.Sid;
        let count = *GetSidSubAuthorityCount(sid);
        count != 0
            && *GetSidSubAuthority(sid, u32::from(count - 1)) < SECURITY_MANDATORY_MEDIUM_RID as u32
    }
}

/// 识别更新器传入的 /UPDATE。Windows 上还需把此参数转发给内嵌的 NSIS，
/// 让它原地升级并保留已有快捷方式和开机启动项。
fn is_update_launch() -> bool {
    std::env::args().any(|arg| arg.eq_ignore_ascii_case("/UPDATE"))
}

/// 在指定注册表分支中优先读取卸载项的 InstallLocation，再查旧版产品键的默认值。
/// 直接调用注册表接口，避免解析命令行输出时丢失中文或空格。
#[cfg(windows)]
fn read_reg_default(hive: &str) -> Option<String> {
    use winreg::{
        enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
        RegKey,
    };
    let registry = RegKey::predef(if hive == "HKCU" {
        HKEY_CURRENT_USER
    } else {
        HKEY_LOCAL_MACHINE
    });
    if let Ok(key) =
        registry.open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\mokidown")
    {
        if let Ok(value) = key.get_value::<String, _>("InstallLocation") {
            let path = value.trim().trim_matches('"');
            if !path.is_empty() {
                return Some(path.to_owned());
            }
        }
    }
    for key in [
        "Software\\hhyufan\\mokidown",
        "Software\\MokiDown\\mokidown",
    ] {
        if let Ok(key) = registry.open_subkey(key) {
            if let Ok(value) = key.get_value::<String, _>("") {
                if !value.is_empty() {
                    return Some(value);
                }
            }
        }
    }
    None
}

/// 读取注册表项的默认值。
#[cfg(not(windows))]
fn read_reg_default(_hive: &str) -> Option<String> {
    None
}

/// Windows 上优先查当前用户的安装记录，再查系统范围的记录。
fn previous_install_directory() -> Option<PathBuf> {
    ["HKCU", "HKLM"]
        .iter()
        .find_map(|hive| read_reg_default(hive))
        .map(PathBuf::from)
}

/// 从更新参数还原正在运行的应用目录，旧版客户端未传有效路径时回查注册表。
/// 路径经 Base64 编码，可避免 ShellExecute 和 NSIS 处理引号时破坏中文或空格。
fn updater_directory() -> Option<PathBuf> {
    use base64::Engine;
    std::env::args()
        .find_map(|argument| {
            let encoded = argument.strip_prefix("/MOKI_DIRECTORY=")?;
            let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
                .decode(encoded)
                .ok()?;
            let directory = String::from_utf8(bytes).ok()?;
            validate_directory(&directory).ok()
        })
        .or_else(previous_install_directory)
}

/// 排除无法安全用于安装的目录。
fn validate_directory(value: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(value);
    if !path.is_absolute()
        || path.parent().is_none()
        || value.contains(char::is_control)
        || (cfg!(windows) && value.contains('"'))
        || path
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("请选择有效的绝对安装路径".into());
    }
    if path.is_file() {
        return Err("安装位置指向一个文件，请选择文件夹".into());
    }
    Ok(path)
}

/// 核查用户选择的目标路径。
fn check_install_directory(path: &Path) -> Result<(), String> {
    std::fs::create_dir_all(path)
        .and_then(|_| tempfile::NamedTempFile::new_in(path))
        .and_then(tempfile::NamedTempFile::close)
        .map_err(|error| format!("无法写入安装目录 {}：{error}", path.display()))
}

/// 读取后台安装进度。
#[cfg(windows)]
fn read_progress(app: &tauri::AppHandle, file: &std::path::Path, previous: &mut String) {
    if let Ok(content) = std::fs::read_to_string(file) {
        // NSIS 可能仍在追加内容，只读取最后一条以换行符结尾的完整记录。
        if let Some(line) = content
            .rsplit_once('\n')
            .and_then(|(complete, _)| complete.lines().next_back())
        {
            if line != previous {
                if let Some((number, stage)) = line.trim().split_once('|') {
                    if let Ok(percent) = number.parse::<u8>() {
                        if percent <= 100 {
                            emit(app, stage, percent);
                            *previous = line.into();
                        }
                    }
                }
            }
        }
    }
}

/// 返回更新标记和建议安装目录。更新时优先沿用客户端传入的位置，
/// 其次查找已有安装，最后使用平台默认目录。无法确定目录时返回错误。
#[tauri::command]
fn startup_info() -> Result<StartupInfo, String> {
    let update = is_update_launch();
    let directory = if update {
        updater_directory().or_else(default_directory)
    } else {
        previous_install_directory().or_else(default_directory)
    };
    directory
        .map(|path| StartupInfo {
            update,
            directory: path.to_string_lossy().into_owned(),
        })
        .ok_or_else(|| "无法读取当前用户的安装目录".into())
}

/// 校验绝对路径后在后台执行安装，通过 install-progress 事件报告进度。
/// 同一时间只允许一个安装任务，成功后记录可供启动的应用路径。
#[tauri::command]
async fn install_application(
    app: tauri::AppHandle,
    state: tauri::State<'_, InstallState>,
    directory: String,
) -> Result<(), String> {
    let folder = validate_directory(&directory)?;
    if state.running.swap(true, Ordering::SeqCst) {
        return Err("安装正在进行".into());
    }
    let state = state.inner().clone();
    let running = state.running.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        emit(&app, "preparing", 3);
        check_install_directory(&folder)?;
        #[cfg(windows)]
        let executable = install_windows(&app, &state.work_dir, &folder)?;
        #[cfg(not(windows))]
        let executable = unix_install::install(&app, &folder, installer_payload()?)?;
        *state.installed.lock().map_err(|e| e.to_string())? = Some(executable);
        emit(&app, "complete", 100);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|result| result);
    running.store(false, Ordering::SeqCst);
    result
}

/// 执行 Windows 安装流程。
#[cfg(windows)]
fn install_windows(
    app: &tauri::AppHandle,
    work_dir: &Path,
    folder: &Path,
) -> Result<PathBuf, String> {
    use std::os::windows::process::CommandExt;

    let temp = stage_payload(work_dir)?;
    let progress = temp.path().join("progress.txt");
    let mut command = silent_payload_command(&temp);
    command.arg(format!("/MOKI_PROGRESS={}", progress.display()));
    if is_update_launch() {
        command.arg("/UPDATE");
    }
    // NSIS 要求 /D 位于命令行末尾，路径即使包含空格也不能加引号。
    command
        .raw_arg(format!("/D={}", folder.display()))
        .creation_flags(0x08000000);
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    let mut previous = String::new();
    let status = loop {
        read_progress(app, &progress, &mut previous);
        if let Some(status) = child.try_wait().map_err(|error| error.to_string())? {
            break status;
        }
        std::thread::sleep(std::time::Duration::from_millis(150));
    };
    if !status.success() {
        return Err(format!(
            "安装未完成（代码 {}）。请先关闭正在运行的 MokiDown，并确认所选目录可写后重试。",
            status.code().unwrap_or(-1)
        ));
    }
    let executable = folder.join("mokidown.exe");
    if !executable.is_file() {
        return Err("安装程序未在所选目录创建应用，请检查安装路径".into());
    }
    Ok(executable)
}

/// 启动本次会话中成功安装的应用，尚未完成安装时返回错误。
/// macOS 通过 open 打开应用包，Windows 和 Linux 直接启动可执行文件。
#[tauri::command]
fn launch_application(
    state: tauri::State<'_, InstallState>,
    after_update: Option<bool>,
) -> Result<(), String> {
    let app = state
        .installed
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("请先完成安装")?;
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("/usr/bin/open");
        command.arg("-a").arg(app);
        if after_update.unwrap_or(false) {
            command.arg("--args");
        }
        command
    };
    #[cfg(not(target_os = "macos"))]
    let mut command = Command::new(app);
    // 主程序据此跳过更新后的原生启动动画，参数须与 src-tauri/src/startup.rs 中的 AFTER_UPDATE_FLAG 一致。
    if after_update.unwrap_or(false) {
        command.arg("--moki-after-update");
    }
    #[cfg(target_os = "macos")]
    if !command.status().map_err(|e| e.to_string())?.success() {
        return Err("无法打开 MokiDown.app".into());
    }
    #[cfg(not(target_os = "macos"))]
    command.spawn().map_err(|e| e.to_string())?;
    Ok(())
}

/// 准备运行环境并启动安装窗口。
fn main() -> std::process::ExitCode {
    use std::process::ExitCode;

    #[cfg(windows)]
    if is_low_integrity_process() {
        show_startup_error("Windows 以低完整性运行了此安装器，限制了对用户目录的写入。请使用输出到普通用户目录的安装包，例如在「下载」中生成的版本。");
        return ExitCode::FAILURE;
    }

    let workspace = match installer_workspace() {
        Ok(workspace) => workspace,
        Err(error) => {
            show_startup_error(&error);
            return ExitCode::FAILURE;
        }
    };
    #[cfg(windows)]
    let runtime = webview2_available();
    // 仅在确定缺少 WebView2 时直接运行内嵌安装器。探测出错时仍尝试创建窗口。
    #[cfg(windows)]
    if matches!(runtime, Ok(false)) {
        if let Err(error) = run_embedded_installer(workspace.path()) {
            show_startup_error(&error);
            return ExitCode::FAILURE;
        }
        return ExitCode::SUCCESS;
    }
    #[cfg(windows)]
    let profile_path = workspace.path().join("webview2");
    let mut context = tauri::generate_context!();
    let window = context.config().app.windows[0].clone();
    context.config_mut().app.windows[0].create = false;
    let app = tauri::Builder::default()
        .manage(InstallState {
            #[cfg(windows)]
            work_dir: workspace.path().to_path_buf(),
            running: Arc::default(),
            installed: Arc::default(),
        })
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            let result =
                tauri::WebviewWindowBuilder::from_config(app, &window).and_then(|builder| {
                    #[cfg(windows)]
                    let builder = builder.data_directory(profile_path);
                    builder.build()
                });
            if let Err(error) = result {
                show_startup_error(&error.to_string());
                app.handle().exit(1);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            startup_info,
            install_application,
            launch_application
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window
                    .state::<InstallState>()
                    .running
                    .load(Ordering::SeqCst)
                {
                    api.prevent_close();
                }
            }
        })
        .build(context);
    match app {
        Ok(app) => {
            let code = app.run_return(|_, _| {});
            drop(workspace);
            if code == 0 {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            }
        }
        Err(error) => {
            #[cfg(windows)]
            if let Err(probe_error) = runtime {
                show_startup_error(&format!("WebView2 检测失败：{probe_error}\n\n{error}"));
                return ExitCode::FAILURE;
            }
            show_startup_error(&error.to_string());
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::validate_directory;

    const ROOT: &str = if cfg!(windows) { "C:/" } else { "/" };

    /// 验证拒绝相对路径和卷根目录。
    #[test]
    fn rejects_relative_paths_and_volume_roots() {
        for value in ["", "mokidown", "./mokidown", ROOT] {
            assert!(validate_directory(value).is_err(), "{value:?}");
        }
    }

    /// 验证拦截上级路径和控制字符。
    #[test]
    fn rejects_parent_components_and_control_characters() {
        for suffix in ["apps/../mokidown", "apps/应用\n目录", "apps/\tmokidown"] {
            let value = format!("{ROOT}{suffix}");
            assert!(validate_directory(&value).is_err(), "{value:?}");
        }
    }

    /// 验证静默安装参数拒绝驱动器相对路径和引号。
    #[cfg(windows)]
    #[test]
    fn rejects_drive_relative_paths_and_quotes_in_nsis_destination() {
        for value in [r"C:mokidown", r"\mokidown", r#"C:\apps\moki"down"#] {
            assert!(validate_directory(value).is_err(), "{value:?}");
        }
    }
}
