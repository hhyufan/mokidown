//! 供图片、引用资源和独立对比文件使用。与文件树监听分离，普通写入不会刷新目录列表。
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use once_cell::sync::Lazy;
use serde::Serialize;
use std::{collections::HashMap, path::PathBuf, sync::Mutex};
use tauri::{Emitter, Window};

type DirectoryWatches = HashMap<(String, String), RecommendedWatcher>;
static WATCHES: Lazy<Mutex<DirectoryWatches>> = Lazy::new(Mutex::default);

#[derive(Clone, Serialize)]
struct ResourcesChanged {
    directory: String,
    names: Vec<String>,
}

/// 窗口销毁时释放它持有的全部目录监听器。
pub(crate) fn forget_window(label: &str) {
    WATCHES
        .lock()
        .unwrap()
        .retain(|(owner, _), _| owner != label);
}

/// 忽略纯访问事件并提取受影响的资源名，重扫时返回空列表。
fn changes(directory: &str, event: Event) -> Option<ResourcesChanged> {
    let rescan = event.need_rescan();
    if !rescan && matches!(event.kind, EventKind::Access(_)) {
        return None;
    }
    let names = if rescan {
        Vec::new()
    } else {
        event
            .paths
            .iter()
            .filter_map(|path| path.file_name()?.to_str().map(str::to_owned))
            .collect()
    };
    Some(ResourcesChanged {
        directory: directory.to_owned(),
        names,
    })
}

/// 每个窗口每个目录只有一个非递归监听器。保留调用方传入的路径，避免 Windows 规范路径前缀导致匹配失败。
#[tauri::command]
pub(crate) fn watch_resource_directory(
    window: Window,
    directory: String,
    enabled: bool,
) -> Result<(), String> {
    let key = (window.label().to_owned(), directory.clone());
    if !enabled {
        WATCHES.lock().unwrap().remove(&key);
        return Ok(());
    }
    let path = PathBuf::from(&directory);
    if !path.is_absolute() || !path.is_dir() {
        return Err("Invalid resource directory".into());
    }
    let mut watcher = notify::recommended_watcher(move |result: Result<Event, notify::Error>| {
        if let Ok(event) = result {
            if let Some(payload) = changes(&directory, event) {
                let _ = window.emit_to(window.label(), "resource-changed", &payload);
            }
        }
    })
    .map_err(|err| err.to_string())?;
    watcher
        .watch(&path, RecursiveMode::NonRecursive)
        .map_err(|err| err.to_string())?;
    WATCHES.lock().unwrap().insert(key, watcher);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::event::{ModifyKind, RenameMode};

    /// 验证替换两端与原位写入均可触发通知。
    #[test]
    fn both_ends_of_replacement_and_in_place_updates_are_reported() {
        let event = Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::Both)))
            .add_path("assets/tmp".into())
            .add_path("assets/file.png".into());
        assert_eq!(changes("assets", event).unwrap().names, ["tmp", "file.png"]);
        let update =
            Event::new(EventKind::Modify(ModifyKind::Any)).add_path("assets/file.png".into());
        assert_eq!(changes("assets", update).unwrap().names, ["file.png"]);
        assert!(changes(
            "assets",
            Event::new(EventKind::Access(notify::event::AccessKind::Any))
        )
        .is_none());
    }
}
