use serde::Serialize;
use std::{
    fs, io,
    path::{Component, Path},
};

/// 一次文件拖放的结果。冲突时返回待确认的路径，成功时说明实际执行的是复制还是移动。
#[derive(Serialize)]
#[serde(rename_all = "camelCase", tag = "status")]
pub(crate) enum Transfer {
    Unchanged,
    Conflict {
        path: String,
    },
    Finished {
        path: String,
        moved: bool,
        directory: bool,
    },
}

/// 编码带终止符的 Windows 宽字符串。
#[cfg(windows)]
fn wide(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

/// 比较源路径和目标路径的卷。
#[cfg(windows)]
fn same_volume(source: &Path, destination: &Path) -> io::Result<bool> {
    use windows::{core::PCWSTR, Win32::Storage::FileSystem::GetVolumePathNameW};
    /// 提取路径所在的卷标识。
    fn volume(path: &Path) -> io::Result<String> {
        let mut root = vec![0; 32768];
        unsafe { GetVolumePathNameW(PCWSTR(wide(path).as_ptr()), &mut root) }
            .map_err(|error| io::Error::other(error.to_string()))?;
        let end = root
            .iter()
            .position(|&value| value == 0)
            .unwrap_or(root.len());
        Ok(String::from_utf16_lossy(&root[..end]).to_lowercase())
    }
    Ok(volume(source)? == volume(destination)?)
}

/// 按当前平台判断能否同卷移动。
#[cfg(unix)]
fn same_volume(source: &Path, destination: &Path) -> io::Result<bool> {
    use std::os::unix::fs::MetadataExt;
    Ok(fs::metadata(source)?.dev() == fs::metadata(destination)?.dev())
}

/// 在目标不存在时移动条目。
#[cfg(windows)]
pub(crate) fn move_entry(source: &Path, target: &Path) -> io::Result<()> {
    use windows::{
        core::PCWSTR,
        Win32::Storage::FileSystem::{MoveFileExW, MOVE_FILE_FLAGS},
    };
    unsafe {
        MoveFileExW(
            PCWSTR(wide(source).as_ptr()),
            PCWSTR(wide(target).as_ptr()),
            MOVE_FILE_FLAGS(0),
        )
    }
    .map_err(|error| io::Error::from_raw_os_error(error.code().0 & 0xffff))
}

/// 执行平台对应的文件移动。
#[cfg(not(windows))]
pub(crate) fn move_entry(source: &Path, target: &Path) -> io::Result<()> {
    if target.symlink_metadata().is_ok() {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(source, target)
}

/// 复制文件或递归复制目录内容。
fn copy_contents(source: &Path, target: &Path) -> io::Result<()> {
    let metadata = source.symlink_metadata()?;
    #[cfg(windows)]
    let reparse = {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let reparse = false;
    if metadata.is_symlink() || reparse {
        return Err(io::Error::other("Copying symbolic links is unsupported"));
    }
    if metadata.is_dir() {
        fs::create_dir(target)?;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            copy_contents(&entry.path(), &target.join(entry.file_name()))?;
        }
        fs::set_permissions(target, metadata.permissions())
    } else if metadata.is_file() {
        fs::copy(source, target).map(|_| ())
    } else {
        Err(io::Error::other("Unsupported file type"))
    }
}

/// 按拖放操作选择移动或复制。
fn transfer(
    source: &Path,
    directory: &Path,
    name: Option<&str>,
    effect: Option<&str>,
) -> io::Result<Transfer> {
    let visible_directory = directory.to_owned();
    let source_name = source
        .file_name()
        .ok_or_else(|| io::Error::other("Invalid source path"))?;
    if source.symlink_metadata()?.is_symlink() {
        return Err(io::Error::other("Symbolic link transfers are unsupported"));
    }
    let source = source.canonicalize()?;
    let directory = directory.canonicalize()?;
    let is_directory = source.is_dir();
    if !directory.is_dir() || (is_directory && directory.starts_with(&source)) {
        return Err(io::Error::other("Invalid destination directory"));
    }
    let filename = match name {
        Some(name)
            if !name.is_empty()
                && !name.contains(['/', '\\', ':'])
                && matches!(
                    Path::new(name).components().next(),
                    Some(Component::Normal(_))
                ) =>
        {
            Path::new(name).as_os_str()
        }
        Some(_) => return Err(io::Error::other("Invalid filename")),
        None => source_name,
    };
    let target = directory.join(filename);
    if target.canonicalize().is_ok_and(|path| path == source) && effect != Some("copy") {
        return Ok(Transfer::Unchanged);
    }
    let path = visible_directory
        .join(filename)
        .to_string_lossy()
        .into_owned();
    match target.symlink_metadata() {
        Ok(_) => return Ok(Transfer::Conflict { path }),
        Err(error) if error.kind() == io::ErrorKind::NotFound => (),
        Err(error) => return Err(error),
    }
    let same = same_volume(&source, &directory)?;
    let moved = same && effect != Some("copy");
    let result = if moved {
        move_entry(&source, &target)
    } else {
        let staging = tempfile::tempdir_in(&directory)?;
        let copy = staging.path().join("entry");
        copy_contents(&source, &copy)?;
        move_entry(&copy, &target)
    };
    match result {
        Ok(()) => Ok(Transfer::Finished {
            path,
            moved,
            directory: is_directory,
        }),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            Ok(Transfer::Conflict { path })
        }
        Err(error) => Err(error),
    }
}

/// 将拖入的文件或目录转移到目标目录。可指定单个文件名，禁止将目录放入自身或子目录。
/// 同卷默认移动，跨卷或显式指定 copy 时先复制到暂存目录。目标已存在时返回冲突，移到原路径时返回未变化。
/// 成功结果包含目标路径和是否移动。符号链接、无效名称及文件系统操作失败会返回错误。
#[tauri::command]
pub(crate) async fn transfer_dropped_entry(
    app: tauri::AppHandle,
    source: String,
    directory: String,
    name: Option<String>,
    effect: Option<String>,
) -> Result<Transfer, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result = transfer(
            Path::new(&source),
            Path::new(&directory),
            name.as_deref(),
            effect.as_deref(),
        )?;
        if let Transfer::Finished {
            path,
            moved,
            directory: false,
        } = &result
        {
            super::history_move::follow(&app, moved.then_some(source.as_str()), path);
        }
        Ok::<_, io::Error>(result)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}

/// 在指定 Windows 窗口启动系统文件拖放，使用自定义预览时尝试隐藏系统缩略图。
/// 调用会等待拖放结束。系统报告移动或源路径已消失时返回 true，复制或未移动时返回 false。
#[cfg(windows)]
pub(crate) fn shell_drag(
    handle: isize,
    path: &Path,
    has_custom_preview: bool,
) -> Result<bool, String> {
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::HWND,
            System::{
                Com::IDataObject,
                Ole::{OleInitialize, OleUninitialize, DROPEFFECT_COPY, DROPEFFECT_MOVE},
            },
            UI::Shell::{BHID_DataObject, IShellItem, SHCreateItemFromParsingName, SHDoDragDrop},
        },
    };
    struct Ole;
    impl Drop for Ole {
        /// 释放拖放操作持有的系统资源。
        fn drop(&mut self) {
            unsafe { OleUninitialize() };
        }
    }
    let wide_path = wide(path);
    unsafe {
        OleInitialize(None).map_err(|error| error.to_string())?;
        let _ole = Ole;
        let item: IShellItem = SHCreateItemFromParsingName(PCWSTR(wide_path.as_ptr()), None)
            .map_err(|error| error.to_string())?;
        let object: IDataObject = item
            .BindToHandler(None, &BHID_DataObject)
            .map_err(|error| error.to_string())?;
        if has_custom_preview {
            if let Err(error) = hide_shell_thumbnail(&object) {
                log::debug!("[file drop] Could not hide the system drag thumbnail: {error}");
            }
        }
        let effect = SHDoDragDrop(
            Some(HWND(handle as *mut _)),
            &object,
            None,
            DROPEFFECT_COPY | DROPEFFECT_MOVE,
        )
        .map_err(|error| error.to_string())?;
        // 资源管理器优化移动时可能不报告移动效果，还需检查源路径是否已消失。
        Ok(effect.0 & DROPEFFECT_MOVE.0 != 0
            || path
                .symlink_metadata()
                .is_err_and(|error| error.kind() == io::ErrorKind::NotFound))
    }
}

/// 隐藏系统拖放缩略图。
#[cfg(windows)]
fn hide_shell_thumbnail(
    object: &windows::Win32::System::Com::IDataObject,
) -> windows::core::Result<()> {
    use windows::Win32::{
        Foundation::{COLORREF, POINT, SIZE},
        Graphics::Gdi::{CreateDIBSection, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS},
        System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
        UI::Shell::{CLSID_DragDropHelper, IDragSourceHelper, SHDRAGIMAGE},
    };

    // 拖拽图像由已有的鼠标穿透预览窗口提供。
    let bitmap_info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: 1,
            biHeight: -1,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut pixels = std::ptr::null_mut();
    // 位图句柄 HBITMAP 的所有权交给系统拖拽图像助手。
    unsafe {
        let helper: IDragSourceHelper =
            CoCreateInstance(&CLSID_DragDropHelper, None, CLSCTX_INPROC_SERVER)?;
        let bitmap = CreateDIBSection(None, &bitmap_info, DIB_RGB_COLORS, &mut pixels, None, 0)?;
        pixels.cast::<u32>().write(0);
        helper.InitializeFromBitmap(
            &SHDRAGIMAGE {
                sizeDragImage: SIZE { cx: 1, cy: 1 },
                ptOffset: POINT { x: 0, y: 0 },
                hbmpDragImage: bitmap,
                crColorKey: COLORREF(0xffffffff),
            },
            object,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 验证目录移动保留内容且不会覆盖目标。
    #[test]
    fn moving_a_directory_keeps_its_contents_and_refuses_to_overwrite() -> io::Result<()> {
        let root = tempfile::tempdir()?;
        let target = root.path().join("target");
        let source = root.path().join("folder");
        fs::create_dir(&target)?;
        fs::create_dir(&source)?;
        fs::create_dir(target.join("folder"))?;
        fs::write(source.join("note.md"), b"file to move")?;
        fs::write(target.join("folder").join("note.md"), b"existing file")?;

        assert!(matches!(
            transfer(&source, &target, None, None)?,
            Transfer::Conflict { .. }
        ));
        assert_eq!(
            fs::read(target.join("folder").join("note.md"))?,
            b"existing file"
        );
        assert!(matches!(
            transfer(&source, &target, Some("folder (2)"), None)?,
            Transfer::Finished {
                moved: true,
                directory: true,
                ..
            }
        ));
        assert!(!source.exists());
        assert_eq!(
            fs::read(target.join("folder (2)").join("note.md"))?,
            b"file to move"
        );
        Ok(())
    }

    /// 验证复制后源文件依然存在。
    #[test]
    fn copying_a_file_preserves_the_source() -> io::Result<()> {
        let root = tempfile::tempdir()?;
        let source = root.path().join("note.md");
        let target = root.path().join("target");
        fs::create_dir(&target)?;
        fs::write(&source, b"file to copy")?;

        assert!(matches!(
            transfer(&source, &target, None, Some("copy"))?,
            Transfer::Finished {
                moved: false,
                directory: false,
                ..
            }
        ));
        assert_eq!(fs::read(&source)?, fs::read(target.join("note.md"))?);
        Ok(())
    }
}
