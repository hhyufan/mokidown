//! 只在用户主动展开“更多选项”时调用当前 Windows Shell 的扩展菜单。
use super::picker_path;
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use tauri::Window;
use windows::{
    core::{Interface, HSTRING, PCSTR, PCWSTR, PSTR},
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
        System::{
            Com::{CoCreateInstance, IPersistFile, CLSCTX_INPROC_SERVER, STGM_READ},
            Ole::{OleInitialize, OleUninitialize},
        },
        UI::{
            Shell::{
                BHID_SFObject, BHID_SFUIObject, Common::ITEMIDLIST, DefSubclassProc, IContextMenu,
                IContextMenu2, IContextMenu3, ILCreateFromPathW, ILFree, IShellFolder, IShellItem,
                IShellLinkW, RemoveWindowSubclass, SHCreateItemFromParsingName,
                SHCreateShellItemArrayFromIDLists, SHObjectProperties, SetWindowSubclass,
                ShellLink, CMF_CANRENAME, CMF_EXTENDEDVERBS, CMF_NORMAL, CMINVOKECOMMANDINFO,
                GCS_VERBA, SHOP_FILEPATH,
            },
            WindowsAndMessaging::{
                CreatePopupMenu, DestroyMenu, GetCursorPos, TrackPopupMenu, HMENU, SW_SHOWNORMAL,
                TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_DRAWITEM, WM_INITMENUPOPUP, WM_MEASUREITEM,
                WM_MENUCHAR,
            },
        },
    },
};

struct Ole;

/// Windows 主文件夹中的真实文件系统目录。顺序、显示名和固定状态均来自 Shell。
#[derive(serde::Serialize)]
pub(crate) struct Place {
    path: PathBuf,
    name: String,
    pinned: bool,
}

/// 使用与资源管理器快速访问相同的 Shell 自动化集合，保留每个条目特有的固定状态。
fn quick_access() -> windows::core::Result<Vec<Place>> {
    use windows::{
        core::BSTR,
        Win32::{
            System::Variant::VARIANT,
            UI::Shell::{FolderItem2, IShellDispatch, Shell},
        },
    };
    let _ole = Ole::enter()?;
    unsafe {
        let shell: IShellDispatch = CoCreateInstance(&Shell, None, CLSCTX_INPROC_SERVER)?;
        let home = shell.NameSpace(&VARIANT::from(
            "shell:::{679f85cb-0220-4080-b29b-5540cc05aab6}",
        ))?;
        let items = home.Items()?;
        let key = BSTR::from("System.Home.IsPinned");
        let mut places = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for index in 0..items.Count()? {
            let Ok(item) = items.Item(&VARIANT::from(index)) else {
                continue;
            };
            if !item.IsFolder().is_ok_and(|value| value.0 != 0)
                || !item.IsFileSystem().is_ok_and(|value| value.0 != 0)
            {
                continue;
            }
            let Ok(value) = item.Path() else { continue };
            let path = PathBuf::from(value.to_string());
            if !picker_path(&path) || !seen.insert(path.to_string_lossy().to_lowercase()) {
                continue;
            }
            // Shell 也把压缩包当作可浏览目录，文件选择器只接受真正的文件夹。
            if path.extension().is_some() && !path.is_dir() {
                continue;
            }
            let pinned = item
                .cast::<FolderItem2>()
                .and_then(|entry| entry.ExtendedProperty(&key))
                .is_ok_and(|value| bool::try_from(&value).unwrap_or(false));
            let name = item
                .Name()
                .map(|name| name.to_string())
                .unwrap_or_else(|_| {
                    path.file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned()
                });
            places.push(Place { path, name, pinned });
        }
        Ok(places)
    }
}

/// 在独立 STA 中读取系统快速访问，慢速扩展或断开的网络目录不阻塞首屏和用户导航。
#[tauri::command]
pub(crate) async fn picker_quick_access(window: Window) -> Result<Vec<Place>, String> {
    if !(window.label() == "main" || window.label().starts_with("reader-")) {
        return Err("invalid".into());
    }
    tauri::async_runtime::spawn_blocking(|| {
        std::thread::spawn(quick_access)
            .join()
            .map_err(|_| "inaccessible".to_owned())?
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}
impl Ole {
    /// 在当前线程初始化 Shell 所需的单线程单元。
    fn enter() -> windows::core::Result<Self> {
        unsafe { OleInitialize(None)? };
        Ok(Self)
    }
}
impl Drop for Ole {
    /// 只释放本次调用取得的 OLE 引用。
    fn drop(&mut self) {
        unsafe { OleUninitialize() };
    }
}

struct ItemId(*const ITEMIDLIST);
impl Drop for ItemId {
    /// 释放 Shell 分配的绝对标识列表，包含部分解析失败的情况。
    fn drop(&mut self) {
        unsafe { ILFree(Some(self.0)) };
    }
}

struct Popup(HMENU);
impl Drop for Popup {
    /// 菜单及所有动态子菜单在命令处理后统一销毁。
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyMenu(self.0);
        }
    }
}

thread_local! {
    static ACTIVE: RefCell<Option<IContextMenu>> = const { RefCell::new(None) };
}

/// 把动态子菜单和自绘菜单消息转给本次 Shell 扩展，其他消息交还宿主。
unsafe extern "system" fn menu_proc(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
    _: usize,
    _: usize,
) -> LRESULT {
    if matches!(msg, WM_INITMENUPOPUP | WM_MENUCHAR)
        || (w.0 == 0 && matches!(msg, WM_DRAWITEM | WM_MEASUREITEM))
    {
        if let Some(menu) = ACTIVE.with(|slot| slot.borrow().clone()) {
            if let Ok(advanced) = menu.cast::<IContextMenu3>() {
                let mut result = LRESULT::default();
                if advanced
                    .HandleMenuMsg2(msg, w, l, Some(&mut result))
                    .is_ok()
                {
                    return result;
                }
            } else if let Ok(legacy) = menu.cast::<IContextMenu2>() {
                if legacy.HandleMenuMsg(msg, w, l).is_ok() {
                    return LRESULT(1);
                }
            }
        }
    }
    DefSubclassProc(hwnd, msg, w, l)
}

/// 空白处取目录背景菜单，选中项按实际文件集合请求系统支持的共同命令。
fn context(hwnd: HWND, directory: &Path, paths: &[PathBuf]) -> windows::core::Result<IContextMenu> {
    unsafe {
        if paths.is_empty() {
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(directory), None)?;
            let folder: IShellFolder = item.BindToHandler(None, &BHID_SFObject)?;
            return folder.CreateViewObject(hwnd);
        }
        let mut ids = Vec::with_capacity(paths.len());
        for path in paths {
            let id = ILCreateFromPathW(&HSTRING::from(path.as_path()));
            if id.is_null() {
                return Err(windows::core::Error::from_win32());
            }
            ids.push(ItemId(id));
        }
        let array =
            SHCreateShellItemArrayFromIDLists(&ids.iter().map(|id| id.0).collect::<Vec<_>>())?;
        array.BindToHandler(None, &BHID_SFUIObject)
    }
}

/// 在窗口所属线程显示菜单，使用系统实际返回的序号，前端不能直接指定要执行的 Shell 动词。
fn show(
    hwnd: HWND,
    directory: &Path,
    paths: &[PathBuf],
    properties: bool,
    extended: bool,
) -> windows::core::Result<&'static str> {
    let _ole = Ole::enter()?;
    unsafe {
        if properties {
            let path = paths.first().map_or(directory, PathBuf::as_path);
            SHObjectProperties(
                Some(hwnd),
                SHOP_FILEPATH,
                &HSTRING::from(path),
                PCWSTR::null(),
            )
            .ok()?;
            return Ok("refresh");
        }
        let menu = context(hwnd, directory, paths)?;
        let popup = Popup(CreatePopupMenu()?);
        let flags = if extended {
            CMF_EXTENDEDVERBS
        } else {
            CMF_NORMAL
        };
        menu.QueryContextMenu(popup.0, 0, 1, 0x7fff, flags | CMF_CANRENAME)
            .ok()?;
        let mut point = POINT::default();
        GetCursorPos(&mut point)?;
        if ACTIVE.with(|slot| slot.borrow().is_some()) {
            return Ok("cancel");
        }
        SetWindowSubclass(hwnd, Some(menu_proc), 1, 0).ok()?;
        ACTIVE.with(|slot| slot.replace(Some(menu.clone())));
        let id = TrackPopupMenu(
            popup.0,
            TPM_RETURNCMD | TPM_RIGHTBUTTON,
            point.x,
            point.y,
            None,
            hwnd,
            None,
        )
        .0;
        ACTIVE.with(|slot| slot.take());
        let _ = RemoveWindowSubclass(hwnd, Some(menu_proc), 1);
        if !(1..=0x7fff).contains(&id) {
            return Ok("cancel");
        }
        let offset = (id - 1) as usize;
        let mut verb = [0u8; 128];
        if menu
            .GetCommandString(
                offset,
                GCS_VERBA,
                None,
                PSTR(verb.as_mut_ptr()),
                verb.len() as u32,
            )
            .is_ok()
        {
            let bytes = verb.split(|byte| *byte == 0).next().unwrap_or_default();
            match bytes.to_ascii_lowercase().as_slice() {
                b"open" if !paths.is_empty() => return Ok("open"),
                b"rename" if paths.len() == 1 => return Ok("rename"),
                b"delete" if !paths.is_empty() => return Ok("remove"),
                b"refresh" => return Ok("refresh"),
                _ => {}
            }
        }
        menu.InvokeCommand(&CMINVOKECOMMANDINFO {
            cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
            hwnd,
            lpVerb: PCSTR(offset as *const u8),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        })?;
    }
    Ok("refresh")
}

/// 使用真实窗口作为所有者，确保扩展菜单、属性页和嵌套窗口能收到键盘消息。
#[tauri::command]
pub(crate) async fn picker_shell(
    window: Window,
    directory: PathBuf,
    paths: Vec<PathBuf>,
    properties: bool,
    extended: bool,
) -> Result<&'static str, String> {
    if !(window.label() == "main" || window.label().starts_with("reader-"))
        || (!picker_path(&directory) && paths.is_empty())
        || paths.iter().any(|path| !picker_path(path))
    {
        return Err("invalid".into());
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let owner = window.clone();
    window
        .run_on_main_thread(move || {
            let result = owner
                .hwnd()
                .map_err(|err| err.to_string())
                .and_then(|hwnd| {
                    show(hwnd, &directory, &paths, properties, extended)
                        .map_err(|err| err.to_string())
                });
            let _ = tx.send(result);
        })
        .map_err(|err| err.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv().map_err(|err| err.to_string())?)
        .await
        .map_err(|err| err.to_string())?
}

/// 只读取用户明确选择的快捷方式目标，不执行目标、不传递快捷方式参数。
fn shortcut(path: &Path) -> windows::core::Result<PathBuf> {
    let _ole = Ole::enter()?;
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        let file: IPersistFile = link.cast()?;
        file.Load(&HSTRING::from(path), STGM_READ)?;
        let mut buf = vec![0u16; 32768];
        link.GetPath(&mut buf, std::ptr::null_mut(), 0)?;
        let end = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        Ok(PathBuf::from(String::from_utf16_lossy(&buf[..end])))
    }
}

/// 在单独的 STA 线程中解析用户选择的快捷方式，避免改变异步执行器的 COM 模式。
#[tauri::command]
pub(crate) async fn picker_shortcut(path: PathBuf) -> Result<PathBuf, String> {
    if !picker_path(&path)
        || !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("lnk"))
    {
        return Err("invalid".into());
    }
    std::thread::spawn(move || shortcut(&path))
        .join()
        .ok()
        .and_then(Result::ok)
        .filter(|target| picker_path(target))
        .ok_or_else(|| "missing".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 自愿在带桌面的机器上比对本机快速访问，普通测试不读取个人最近位置。
    #[test]
    #[ignore]
    fn local_quick_access() {
        let entries = quick_access().unwrap();
        for entry in &entries {
            println!("{} {}", entry.name, entry.pinned);
            assert!(entry.path.is_absolute());
        }
    }

    /// 验证真实系统能提供背景、多选文件和目录的 Shell 菜单，不显示菜单或执行命令。
    #[test]
    fn windows_shell_contexts() {
        let _ole = Ole::enter().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let paths = [dir.path().join("1.txt"), dir.path().join("2.txt")];
        for path in &paths {
            std::fs::write(path, "sample").unwrap();
        }
        for files in [
            &[][..],
            &paths[..1],
            &paths[..],
            &[dir.path().to_owned()][..],
        ] {
            let _menu = context(HWND::default(), dir.path(), files).unwrap();
        }
    }

    /// 使用 Shell 创建带空格与中文路径的临时快捷方式并读取真实目标。
    #[test]
    fn resolves_local_shortcut() {
        let _ole = Ole::enter().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let original = dir.path().join("测试 文档.md");
        let path = dir.path().join("文档.lnk");
        std::fs::write(&original, "sample").unwrap();
        unsafe {
            let link: IShellLinkW =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            link.SetPath(&HSTRING::from(original.as_path())).unwrap();
            let file: IPersistFile = link.cast().unwrap();
            file.Save(&HSTRING::from(path.as_path()), true).unwrap();
        }
        assert_eq!(shortcut(&path).unwrap(), original);
    }
}
