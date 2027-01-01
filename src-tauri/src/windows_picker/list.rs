//! 文件选择器使用 Windows 隐藏属性和文件名通配规则，不受项目忽略规则影响。
use super::picker_path;
use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    fs, io,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::UNIX_EPOCH,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_SYSTEM,
};

static SEARCHES: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    LazyLock::new(Default::default);

#[derive(Serialize)]
struct Entry {
    path: PathBuf,
    name: String,
    is_dir: bool,
    hidden: bool,
    size: u64,
    modified: u64,
}

/// 一次浏览或搜索返回的文件元数据，截断时由前端提示缩小范围。
#[derive(Serialize, Default)]
pub(crate) struct Listing {
    entries: Vec<Entry>,
    truncated: bool,
}

/// 按字符匹配问号和星号，避免系统旧式匹配函数在中文文件名中把单个汉字按多字节计算。
fn matches(name: &str, mask: &[char]) -> bool {
    let name: Vec<_> = name.chars().collect();
    let (mut i, mut j, mut resume) = (0, 0, 0);
    let mut star = None;
    while i < name.len() {
        if mask.get(j) == Some(&'?') || mask.get(j) == Some(&name[i]) {
            i += 1;
            j += 1;
        } else if mask.get(j) == Some(&'*') {
            j += 1;
            star = Some(j);
            resume = i;
        } else if let Some(next) = star {
            j = next;
            resume += 1;
            i = resume;
        } else {
            return false;
        }
    }
    mask[j..].iter().all(|c| *c == '*')
}

/// 枚举单层或广度优先搜索子目录。目录联接和符号链接只列出自身，避免循环和越界搜索。
fn list(root: &Path, query: &str, hidden: bool, cancel: &AtomicBool) -> io::Result<Listing> {
    let mut queue = VecDeque::from([root.to_owned()]);
    let term = query.trim().to_lowercase();
    let recursive = !term.is_empty();
    let masks = term.contains(['*', '?']).then(|| {
        term.split(';')
            .map(|raw| {
                let value = raw.trim();
                (if value == "*.*" { "*" } else { value })
                    .chars()
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>()
    });
    let mut result = Listing::default();
    while let Some(dir) = queue.pop_front() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let files = match fs::read_dir(&dir) {
            Ok(files) => files,
            Err(err) if dir == root => return Err(err),
            Err(_) => continue,
        };
        for file in files.flatten() {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let Ok(info) = file.metadata() else { continue };
            let attrs = info.file_attributes();
            let is_hidden = attrs & FILE_ATTRIBUTE_HIDDEN != 0;
            if is_hidden && (!hidden || attrs & FILE_ATTRIBUTE_SYSTEM != 0) {
                continue;
            }
            if recursive && info.is_dir() && attrs & FILE_ATTRIBUTE_REPARSE_POINT == 0 {
                queue.push_back(file.path());
            }
            let name = file.file_name().to_string_lossy().into_owned();
            if let Some(patterns) = &masks {
                let lower = name.to_lowercase();
                if !patterns.iter().any(|pattern| matches(&lower, pattern)) {
                    continue;
                }
            } else if recursive && !name.to_lowercase().contains(&term) {
                continue;
            }
            if recursive && result.entries.len() == 10000 {
                result.truncated = true;
                return Ok(result);
            }
            result.entries.push(Entry {
                path: file.path(),
                name,
                is_dir: info.is_dir(),
                hidden: is_hidden,
                size: info.len(),
                modified: info
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_secs()),
            });
        }
    }
    Ok(result)
}

/// 仅取消发起窗口自己的递归搜索，不影响工作区或其他窗口。
#[tauri::command]
pub(crate) fn picker_stop_search(window: tauri::Window) {
    if let Ok(mut jobs) = SEARCHES.lock() {
        if let Some(job) = jobs.remove(window.label()) {
            job.store(true, Ordering::Relaxed);
        }
    }
}

/// 把耗时的网络盘和目录枚举移出界面线程，搜索过程中只读文件系统元数据。
#[tauri::command]
pub(crate) async fn picker_list(
    window: tauri::Window,
    directory: PathBuf,
    query: String,
    hidden: bool,
) -> Result<Listing, String> {
    if !picker_path(&directory) || query.len() > 4096 || query.contains('\0') {
        return Err("invalid".into());
    }
    let token = Arc::new(AtomicBool::new(false));
    let key = window.label().to_owned();
    if !query.is_empty() {
        let mut jobs = SEARCHES.lock().map_err(|_| "inaccessible")?;
        if let Some(job) = jobs.insert(key.clone(), token.clone()) {
            job.store(true, Ordering::Relaxed);
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        let result = list(&directory, &query, hidden, &token);
        if !query.is_empty() {
            if let Ok(mut jobs) = SEARCHES.lock() {
                if jobs.get(&key).is_some_and(|job| Arc::ptr_eq(job, &token)) {
                    jobs.remove(&key);
                }
            }
        }
        result.map_err(|_| "inaccessible".into())
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 普通浏览不递归，搜索可匹配中文、大小写和系统通配符，取消立即停止。
    #[test]
    fn picks_by_filename() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("文件夹");
        fs::create_dir(&sub).unwrap();
        fs::write(sub.join("文档.MD"), "file").unwrap();
        fs::write(sub.join("文档.txt"), "file").unwrap();
        let cancel = AtomicBool::new(false);
        for (term, expected) in [("", 1), ("文档", 2), ("*.md", 1), ("文?.txt", 1)] {
            assert_eq!(
                list(dir.path(), term, false, &cancel)
                    .unwrap()
                    .entries
                    .len(),
                expected
            );
        }
        cancel.store(true, Ordering::Relaxed);
        assert!(list(dir.path(), "*", true, &cancel)
            .unwrap()
            .entries
            .is_empty());
    }
}
