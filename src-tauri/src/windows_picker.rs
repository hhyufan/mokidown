//! Windows 选择器只在确认后为选中的路径补齐原生文件对话框的访问范围。
use serde::Serialize;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Window};
use tauri_plugin_fs::FsExt;
use windows_sys::Win32::Storage::FileSystem::GetLogicalDrives;
pub(crate) mod list;
pub(crate) mod shell;
pub(crate) mod thumbnail;

/// 对话框可直接浏览的已知目录、逻辑驱动器及系统显示偏好。
#[derive(Serialize)]
pub(super) struct Locations {
    folders: Vec<(&'static str, PathBuf)>,
    drives: Vec<String>,
    hidden: bool,
    aliases: std::collections::HashMap<&'static str, PathBuf>,
}

/// 读取 Windows 实际已知文件夹，兼容移动到其他盘符或 OneDrive 的桌面和文档。
#[tauri::command]
pub(super) async fn picker_locations(app: AppHandle) -> Locations {
    let paths = app.path();
    let folders = [
        ("home", paths.home_dir()),
        ("desktop", paths.desktop_dir()),
        ("downloads", paths.download_dir()),
        ("documents", paths.document_dir()),
        ("pictures", paths.picture_dir()),
        ("music", paths.audio_dir()),
        ("videos", paths.video_dir()),
    ]
    .into_iter()
    .filter_map(|(key, path)| path.ok().map(|path| (key, path)))
    .collect();
    // SAFETY: 此无参调用只返回盘符位图，避免在列举盘符时访问离线网络盘。
    let mask = unsafe { GetLogicalDrives() };
    let drives = (b'A'..=b'Z')
        .filter(|letter| mask & (1 << (letter - b'A')) != 0)
        .map(|letter| format!("{}:\\", letter as char))
        .collect();
    use windows::Win32::UI::Shell::{SHGetSettings, SHELLFLAGSTATE, SSF_SHOWALLOBJECTS};
    let mut flags = SHELLFLAGSTATE::default();
    unsafe { SHGetSettings(&mut flags, SSF_SHOWALLOBJECTS.0) };
    // 地址栏只展开约定的系统路径，避免把任意环境变量（例如凭据）返回给网页。
    let aliases = [
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "TEMP",
        "TMP",
        "WINDIR",
        "SYSTEMROOT",
        "PROGRAMDATA",
        "PROGRAMFILES",
        "PROGRAMFILES(X86)",
        "ONEDRIVE",
        "PUBLIC",
        "SYSTEMDRIVE",
    ]
    .into_iter()
    .filter_map(|key| std::env::var_os(key).map(|value| (key, PathBuf::from(value))))
    .collect();
    Locations {
        folders,
        drives,
        hidden: flags._bitfield & 1 != 0,
        aliases,
    }
}

/// 限定普通盘符和 UNC 共享，拒绝设备路径、通配符及 NTFS 备用数据流。
fn picker_path(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    path.is_absolute()
        && matches!(
            path.components().next(),
            Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::UNC(..))
        )
        && !path.to_string_lossy().contains(['*', '?'])
        && path.components().all(|part| match part {
            Component::Normal(name) => !name.to_string_lossy().contains(':'),
            Component::ParentDir => false,
            _ => true,
        })
}

/// 只能在当前目录下新建单个目录。同名时不合并，不覆盖。
#[tauri::command]
pub(super) async fn picker_create_folder(directory: PathBuf, name: String) -> Result<(), String> {
    if !picker_path(&directory)
        || name.is_empty()
        || name.contains(['/', '\\', ':', '*', '?'])
        || name.ends_with(['.', ' '])
    {
        return Err("invalid".into());
    }
    fs::create_dir(directory.join(name)).map_err(|err| match err.kind() {
        ErrorKind::AlreadyExists => "exists".into(),
        _ => "inaccessible".into(),
    })
}

/// 区分路径不存在、目录导航和覆盖确认。访问失败时绝不将目标当成新文件。
fn validate_selection(path: &Path, mode: &str, overwrite: bool) -> Result<(), &'static str> {
    if !picker_path(path) {
        return Err("invalid");
    }
    match fs::metadata(path) {
        Ok(info) if info.is_dir() && mode == "directory" => Ok(()),
        Ok(info) if info.is_dir() => Err("directory"),
        Ok(info) if !info.is_file() || mode == "directory" => Err("notFolder"),
        Ok(_) if mode == "save" && !overwrite => Err("overwrite"),
        Ok(_) => Ok(()),
        Err(err) if err.kind() != ErrorKind::NotFound => Err("inaccessible"),
        Err(_) if mode == "save" && path.parent().is_some_and(Path::is_dir) => Ok(()),
        Err(_) => Err("missing"),
    }
}

/// 仅对确认后的完整选择放行，不给浏览过的目录或其子树追加权限。
#[tauri::command]
pub(super) async fn picker_accept(
    window: Window,
    paths: Vec<PathBuf>,
    mode: String,
    overwrite: bool,
) -> Result<(), String> {
    if paths.is_empty()
        || !matches!(mode.as_str(), "open" | "save" | "directory")
        || (mode == "save" && paths.len() != 1)
        || !(window.label() == "main" || (window.label().starts_with("reader-") && mode == "save"))
    {
        return Err("invalid".into());
    }
    for path in &paths {
        validate_selection(path, &mode, overwrite)?;
    }
    let scope = window.fs_scope();
    let app_scope = window.state::<tauri::scope::Scopes>();
    for path in paths {
        if mode == "directory" {
            scope
                .allow_directory(&path, false)
                .map_err(|e| e.to_string())?;
            app_scope
                .allow_directory(&path, false)
                .map_err(|e| e.to_string())?;
        } else {
            scope.allow_file(&path).map_err(|e| e.to_string())?;
            app_scope.allow_file(&path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 覆盖需要再次确认，目录和不存在的文件不能当成已选文件，校验本身不写入。
    #[test]
    fn selection_modes_and_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("note.md");
        assert_eq!(validate_selection(&path, "open", false), Err("missing"));
        assert!(validate_selection(&path, "save", false).is_ok());
        assert!(!path.exists());
        fs::write(&path, "before").unwrap();
        assert_eq!(validate_selection(&path, "save", false), Err("overwrite"));
        assert!(validate_selection(&path, "save", true).is_ok());
        assert_eq!(fs::read_to_string(&path).unwrap(), "before");
        assert_eq!(
            validate_selection(&path, "directory", false),
            Err("notFolder")
        );
        assert_eq!(
            validate_selection(dir.path(), "open", false),
            Err("directory")
        );
        assert!(validate_selection(dir.path(), "directory", false).is_ok());
        assert!(picker_path(Path::new(r"\\server\share\dir")));
        for invalid in [
            r"relative",
            r"\\.\COM1",
            r"C:\*.txt",
            r"C:\a:stream",
            r"C:\..\a",
        ] {
            assert!(!picker_path(Path::new(invalid)));
        }
    }
}
