//! 只有编辑器确认成功的文件操作才能接续本地历史。路径记录仅用于展示，读取和保存始终以当前路径为准。

use super::{
    atomic_write, editor_data_dir, list_history_timestamps, sha256_hex, HISTORY_WRITE_LOCK,
};
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

const ORIGINS: &str = "origins.json";
const MOVES: &str = "moves.json";

#[derive(serde::Serialize, serde::Deserialize)]
struct FileMove {
    id: String,
    from: String,
    to: String,
}

/// 读取编辑器最近确认的文件移动。保留操作顺序供离线插件接续，独立于历史快照是否已经创建。
fn read_moves(root: &Path) -> Result<Vec<FileMove>, String> {
    match fs::read(root.join(MOVES)) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| error.to_string()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.to_string()),
    }
}

/// 仅返回两端均处在授权目录下的相对路径，不向插件暴露其他工作区。
pub(super) fn workspace_moves(
    app: &tauri::AppHandle,
    workspace: &Path,
) -> Result<serde_json::Value, String> {
    let root = editor_data_dir(app).map_err(|error| error.to_string())?;
    let moves = read_moves(&root.join("history"))?;
    let relative = |path: &str| {
        let relative = Path::new(path).strip_prefix(workspace).ok()?;
        if !relative
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)))
        {
            return None;
        }
        Some(relative.to_str()?.replace(std::path::MAIN_SEPARATOR, "/"))
    };
    let records = moves
        .into_iter()
        .filter_map(|item| {
            Some(FileMove {
                id: item.id,
                from: relative(&item.from)?,
                to: relative(&item.to)?,
            })
        })
        .collect::<Vec<_>>();
    serde_json::to_value(records).map_err(|error| error.to_string())
}

/// 只保留最近 256 条移动，避免随工作区的使用时间无限增长。
fn append_move(root: &Path, from: &str, to: &str) -> Result<(), String> {
    let mut moves = read_moves(root)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let id = sha256_hex(format!("{now}:{from}:{to}").as_bytes());
    moves.push(FileMove {
        id,
        from: from.to_owned(),
        to: to.to_owned(),
    });
    moves.drain(..moves.len().saturating_sub(256));
    atomic_write(
        &root.join(MOVES),
        &serde_json::to_vec(&moves).map_err(|error| error.to_string())?,
    )
}

/// 复用原有的路径摘要目录，旧版历史不需要在启动时迁移。
pub(super) fn directory(root: &Path, path: &str) -> PathBuf {
    let exact = root.join(sha256_hex(path.as_bytes()));
    #[cfg(windows)]
    if !exact.exists() && Path::new(path).is_absolute() {
        // Windows 文件选择器、工作区插件和拖放可能传入不同样式的同一路径。
        // 优先使用现存的旧目录，首次捕获统一使用本机分隔符。
        let native = path.replace('/', "\\");
        let normal = native
            .strip_prefix(r"\\?\")
            .filter(|p| !p.starts_with("UNC\\"))
            .unwrap_or(&native);
        let canonical = root.join(sha256_hex(normal.as_bytes()));
        if canonical.exists() {
            return canonical;
        }
        for alias in [normal.replace('\\', "/"), format!(r"\\?\{normal}")] {
            let legacy = root.join(sha256_hex(alias.as_bytes()));
            if legacy.exists() {
                return legacy;
            }
        }
        return canonical;
    }
    exact
}

/// 读取版本各自的原始路径。未发生过移动的文件没有这份索引。
pub(super) fn origins(dir: &Path) -> Result<BTreeMap<u64, String>, String> {
    match fs::read(dir.join(ORIGINS)) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| error.to_string()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(error) => Err(error.to_string()),
    }
}

/// 文件操作已在磁盘成功。历史缓存出错时单独记录，避免调用方再次执行改名或移动。
pub(super) fn follow(app: &tauri::AppHandle, source: Option<&str>, destination: &str) {
    #[cfg(desktop)]
    crate::workspace_git::editor_moves::record(source, destination);
    let result = editor_data_dir(app)
        .map_err(|error| error.to_string())
        .and_then(|root| relocate(&root.join("history"), source, destination));
    if let Err(error) = result {
        log::warn!("本地历史迁移失败: {error}");
    }
}

/// 仅转移明确移动的历史，复制操作传入空来源。目标曾被别的文件使用时隔离旧版本，绝不合并或覆盖。
fn relocate(root: &Path, source: Option<&str>, destination: &str) -> Result<(), String> {
    if source == Some(destination) {
        return Ok(());
    }
    let _guard = HISTORY_WRITE_LOCK
        .lock()
        .map_err(|error| error.to_string())?;
    if let Some(path) = source {
        if let Err(error) = append_move(root, path, destination) {
            log::warn!("无法记录工作区文件改名: {error}");
        }
    }
    let target = directory(root, destination);
    let previous = source.map(|path| directory(root, path));
    if previous.as_ref() == Some(&target) {
        return Ok(());
    }
    if let (Some(path), Some(dir)) = (source, &previous) {
        if dir.is_dir() {
            let mut old = origins(dir)?;
            let mut paths = BTreeMap::new();
            for ts in list_history_timestamps(dir)? {
                paths.insert(ts, old.remove(&ts).unwrap_or_else(|| path.to_owned()));
            }
            // 在源目录内一次性提交索引，随后连同快照、回滚记录一起移动。
            let bytes = serde_json::to_vec(&paths).map_err(|error| error.to_string())?;
            atomic_write(&dir.join(ORIGINS), &bytes)?;
        }
    }
    if target.exists() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let archive = target.with_extension(format!("retired-{nonce}"));
        fs::rename(&target, archive).map_err(|error| error.to_string())?;
    }
    if let Some(dir) = previous.filter(|dir| dir.is_dir()) {
        fs::rename(dir, target).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{capture_history_in, capture_history_with_source, list_history_entries};

    /// 多次改名保留每个版本当时的后缀和回滚来源，旧路径被新文件占用后互不串联。
    #[test]
    fn history_follows_confirmed_moves_and_preserves_snapshot_paths() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let first = directory(root, "a.html");
        let second = directory(root, "a.ts");
        let third = directory(root, "src/a.ts");
        capture_history_in(&first, "html", true).unwrap();
        let ts = list_history_timestamps(&first).unwrap()[0];
        capture_history_in(&second, "unrelated", true).unwrap();
        relocate(root, Some("a.html"), "a.ts").unwrap();
        assert!(!first.exists());
        capture_history_with_source(&second, "typescript", true, Some(ts)).unwrap();
        relocate(root, Some("a.ts"), "src/a.ts").unwrap();
        capture_history_in(&third, "current", true).unwrap();
        let moves = read_moves(root).unwrap();
        assert_eq!(moves.len(), 2);
        assert_eq!(moves[0].from, "a.html");
        assert_eq!(moves[1].to, "src/a.ts");
        let versions = list_history_entries(&third).unwrap();
        assert_eq!(versions.len(), 3);
        assert_eq!(versions[0].original_path, None);
        assert_eq!(versions[1].original_path.as_deref(), Some("a.ts"));
        assert_eq!(versions[1].restored_from, Some(ts));
        assert_eq!(versions[2].original_path.as_deref(), Some("a.html"));
        assert_eq!(fs::read(third.join(ts.to_string())).unwrap(), b"html");
        capture_history_in(&first, "new", true).unwrap();
        assert_eq!(list_history_entries(&first).unwrap().len(), 1);
        assert_eq!(list_history_entries(&third).unwrap().len(), 3);
    }

    /// Windows 旧快照可能来自采用斜杠的插件，新路径必须沿用同一历史。
    #[cfg(windows)]
    #[test]
    fn windows_history_accepts_legacy_slashes() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let legacy = root.join(sha256_hex(b"C:/notes/old.md"));
        capture_history_in(&legacy, "previous", true).unwrap();
        assert_eq!(directory(root, r"\\?\C:\notes\old.md"), legacy);
        relocate(root, Some(r"C:\notes\old.md"), "C:/notes/new.md").unwrap();
        assert_eq!(
            list_history_entries(&directory(root, r"C:\notes\new.md"))
                .unwrap()
                .len(),
            1
        );
    }

    /// 复制出来的文件不能接管源文件历史，也不能继承同一目标路径之前留下的版本。
    #[test]
    fn history_copy_starts_a_separate_timeline() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let first = directory(root, "original.md");
        let second = directory(root, "copy.md");
        capture_history_in(&first, "same", true).unwrap();
        capture_history_in(&second, "same", true).unwrap();
        relocate(root, None, "copy.md").unwrap();
        assert!(list_history_entries(&second).unwrap().is_empty());
        assert_eq!(list_history_entries(&first).unwrap().len(), 1);
        assert_eq!(fs::read_dir(root).unwrap().count(), 2);
    }
}
