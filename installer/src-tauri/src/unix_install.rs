use std::fs;
use std::path::{Path, PathBuf};
#[cfg(target_os = "macos")]
use std::process::Command;
#[cfg(target_os = "linux")]
use std::{io::Write, os::unix::fs::PermissionsExt};

/// 在已创建的目标目录内暂存并安装应用，返回 macOS 应用包或 Linux 可执行文件的路径。
pub fn install(
    app: &tauri::AppHandle,
    directory: &Path,
    payload: &[u8],
) -> Result<PathBuf, String> {
    let directory = directory
        .canonicalize()
        .map_err(|error| error.to_string())?;
    super::emit(app, "copying", 25);
    let staging = tempfile::tempdir_in(&directory).map_err(|error| error.to_string())?;
    let result = install_payload(app, &directory, staging.path(), payload);
    #[cfg(target_os = "macos")]
    if result.is_err() && staging.path().join("previous.app").exists() {
        // 恢复旧应用失败时保留备份，方便用户按错误提示中的路径手动恢复。
        staging.keep();
    }
    result.map_err(|error| format!("无法安装到 {}：{error}", directory.display()))
}

/// 部署安装包中的应用文件。
#[cfg(target_os = "macos")]
fn install_payload(
    app: &tauri::AppHandle,
    directory: &Path,
    staging: &Path,
    payload: &[u8],
) -> std::io::Result<PathBuf> {
    let archive = staging.join("mokidown.zip");
    fs::write(&archive, payload)?;
    let result = Command::new("/usr/bin/ditto")
        .args(["-x", "-k"])
        .arg(&archive)
        .arg(staging)
        .output()?;
    if !result.status.success() {
        return Err(std::io::Error::other(
            String::from_utf8_lossy(&result.stderr).trim().to_owned(),
        ));
    }
    let staged = staging.join("mokidown.app");
    let destination = directory.join("MokiDown.app");
    if !is_mokidown_bundle(&staged) {
        return Err(std::io::Error::other("安装包没有有效的 MokiDown 应用"));
    }
    super::emit(app, "registering", 78);
    match fs::symlink_metadata(&destination) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            fs::rename(staged, &destination)?;
        }
        Ok(metadata) if metadata.is_dir() && is_mokidown_bundle(&destination) => {
            // 先把旧应用移到同一卷的暂存目录，替换失败时可原路改名恢复。
            let previous = staging.join("previous.app");
            fs::rename(&destination, &previous)?;
            if let Err(error) = fs::rename(staged, &destination) {
                if let Err(restore_error) = fs::rename(&previous, &destination) {
                    return Err(std::io::Error::other(format!(
                        "{error}; {restore_error}; 旧应用位于 {}",
                        previous.display()
                    )));
                }
                return Err(error);
            }
        }
        Ok(_) => return Err(std::io::Error::other("安装位置已有其他文件或应用")),
        Err(error) => return Err(error),
    }
    Ok(destination)
}

/// 判断已有目录是否属于本应用。
#[cfg(target_os = "macos")]
fn is_mokidown_bundle(path: &Path) -> bool {
    path.join("Contents/MacOS/mokidown").is_file()
        && Command::new("/usr/bin/plutil")
            .args(["-extract", "CFBundleIdentifier", "raw", "-o", "-"])
            .arg(path.join("Contents/Info.plist"))
            .output()
            .is_ok_and(|result| {
                result.status.success()
                    && String::from_utf8_lossy(&result.stdout).trim() == "com.mokidown.app"
            })
}

/// 部署当前平台的安装载荷。
#[cfg(target_os = "linux")]
fn install_payload(
    app: &tauri::AppHandle,
    directory: &Path,
    staging: &Path,
    payload: &[u8],
) -> std::io::Result<PathBuf> {
    let executable = directory.join("mokidown");
    let icon = directory.join("com.mokidown.app.png");
    let staged_executable = staging.join("mokidown");
    fs::write(&staged_executable, payload)?;
    fs::set_permissions(&staged_executable, fs::Permissions::from_mode(0o755))?;
    let staged_icon = staging.join("icon.png");
    fs::write(
        &staged_icon,
        include_bytes!("../../../src-tauri/icons/128x128.png"),
    )?;

    let applications = dirs::data_dir()
        .ok_or_else(|| std::io::Error::other("无法定位应用菜单目录"))?
        .join("applications");
    fs::create_dir_all(&applications)?;
    let mut desktop_file = tempfile::NamedTempFile::new_in(&applications)?;
    write!(
        desktop_file,
        "[Desktop Entry]\nType=Application\nName=MokiDown\nExec={} %F\nIcon={}\nTerminal=false\nCategories=Utility;TextEditor;\nMimeType=text/markdown;text/x-markdown;\n",
        desktop_exec_path(&executable),
        desktop_string(&icon.to_string_lossy()),
    )?;
    desktop_file
        .as_file()
        .set_permissions(fs::Permissions::from_mode(0o644))?;
    super::emit(app, "shortcuts", 78);
    fs::rename(staged_icon, icon)?;
    fs::rename(staged_executable, &executable)?;
    desktop_file.persist(applications.join("com.mokidown.app.desktop"))?;
    let _ = std::process::Command::new("update-desktop-database")
        .arg(applications)
        .status();
    Ok(executable)
}

/// 转义桌面入口文件中的文本。
#[cfg(target_os = "linux")]
fn desktop_string(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
        .replace('\t', "\\t")
}

/// 为桌面启动命令转义可执行文件路径。
#[cfg(target_os = "linux")]
fn desktop_exec_path(path: &Path) -> String {
    // 先转义 Exec 引号内的特殊字符和字段码前缀 %，再按桌面文件的字符串规则转义。
    let path = path
        .to_string_lossy()
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('`', "\\`")
        .replace('$', "\\$")
        .replace('%', "%%");
    desktop_string(&format!("\"{path}\""))
}
