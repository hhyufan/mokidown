//! 在磁盘上构建按自然顺序排列的目录快照。枚举、排序和随机翻页都无需将整个目录常驻内存。
use crate::FileInfo;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;
use tauri::AppHandle;
#[cfg(not(all(windows, debug_assertions)))]
use tauri::Manager;
use tempfile::TempDir;

const CHUNK_SIZE: usize = 4096;
const MERGE_WIDTH: usize = 32;
const PAGE_SIZE: usize = 256;
// 文件浏览器使用默认作用域。项目树为每个展开的目录分配独立作用域，加载子目录时不会让父目录索引失效。
static ACTIVE: Lazy<Mutex<HashMap<String, IndexState>>> = Lazy::new(|| Mutex::new(HashMap::new()));
// 同一时间只允许一个构建任务读写磁盘，过期任务在检查点退出。
static BUILD_LOCK: Mutex<()> = Mutex::new(());

struct Job {
    id: String,
    cancelled: Arc<AtomicBool>,
    snapshot: Option<Arc<Snapshot>>,
}

#[derive(Default)]
struct IndexState {
    generation: u64,
    job: Option<Job>,
}

impl IndexState {
    /// 按代次启动目录索引并处理旧任务。
    fn begin(
        &mut self,
        generation: u64,
        id: String,
        cancelled: Arc<AtomicBool>,
    ) -> Result<(), String> {
        if generation <= self.generation {
            return Err("Directory index expired".into());
        }
        self.generation = generation;
        if let Some(previous) = self.job.take() {
            previous.cancelled.store(true, AtomicOrdering::Relaxed);
        }
        self.job = Some(Job {
            id,
            cancelled,
            snapshot: None,
        });
        Ok(())
    }

    /// 记录关闭代次以拒绝迟到的打开请求。
    fn close(&mut self, generation: u64, id: &str) {
        // 关闭请求可能比异步打开更早到达，仍需记录代次，防止迟到的打开请求重建索引。
        if generation > self.generation
            || (generation == self.generation && self.job.as_ref().is_some_and(|job| job.id == id))
        {
            self.generation = generation;
            if let Some(job) = self.job.take() {
                job.cancelled.store(true, AtomicOrdering::Relaxed);
            }
        }
    }
}

struct Snapshot {
    directory: TempDir,
    total: usize,
}

/// 目录分页快照的句柄和范围。前端按此快照的页大小取数，规范路径用于区分目录。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IndexInfo {
    id: String,
    total: usize,
    page_size: usize,
    canonical_path: String,
}

#[derive(Clone, Copy)]
enum Field {
    Name,
    Size,
    Time,
}

#[derive(Clone, Copy)]
struct Sort {
    field: Field,
    descending: bool,
}

/// 分页中的一条文件记录。子目录附带探测到的可读状态和失败原因，内部排序键不发送给前端。
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Entry {
    #[serde(flatten)]
    info: FileInfo,
    #[serde(skip)]
    key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    directory_state: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    directory_error: Option<String>,
}

impl std::ops::Deref for Entry {
    type Target = FileInfo;
    /// 访问守卫持有的索引内容。
    fn deref(&self) -> &Self::Target {
        &self.info
    }
}

/// 检查子目录的可访问状态。
fn inspect_directory(path: &Path) -> (String, Option<String>) {
    match fs::read_dir(path).and_then(|mut entries| entries.next().transpose()) {
        Ok(None) => ("empty".into(), None),
        Ok(Some(_)) => ("readable".into(), None),
        Err(error) => ("unreadable".into(), Some(error.to_string())),
    }
}

impl Entry {
    /// 在目录项中附带子目录探测结果。
    fn new(info: FileInfo) -> Self {
        let (directory_state, directory_error) = if info.is_dir {
            let (state, error) = inspect_directory(Path::new(&info.path));
            (Some(state), error)
        } else {
            (None, None)
        };
        Self {
            key: info.name.to_lowercase(),
            info,
            directory_state,
            directory_error,
        }
    }
}

// 直接比较连续数字表示的大小，避免将长数字串解析为整数时溢出。
/// 按数字片段比较自然顺序。
fn natural(left: &str, right: &str) -> Ordering {
    let (a, b) = (left.as_bytes(), right.as_bytes());
    let (mut i, mut j) = (0, 0);
    while i < a.len() && j < b.len() {
        if a[i].is_ascii_digit() && b[j].is_ascii_digit() {
            let (start_a, start_b) = (i, j);
            while i < a.len() && a[i].is_ascii_digit() {
                i += 1;
            }
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            let mut x = start_a;
            let mut y = start_b;
            while x < i && a[x] == b'0' {
                x += 1;
            }
            while y < j && b[y] == b'0' {
                y += 1;
            }
            let order = (i - x).cmp(&(j - y)).then_with(|| a[x..i].cmp(&b[y..j]));
            if order != Ordering::Equal {
                return order;
            }
        } else {
            let order = a[i].cmp(&b[j]);
            if order != Ordering::Equal {
                return order;
            }
            i += 1;
            j += 1;
        }
    }
    (a.len() - i).cmp(&(b.len() - j))
}

impl Sort {
    /// 按所选字段和方向排列目录项。
    fn compare(self, a: &Entry, b: &Entry) -> Ordering {
        let folders = b.info.is_dir.cmp(&a.info.is_dir);
        if folders != Ordering::Equal {
            return folders;
        }
        let order = match self.field {
            Field::Name => Ordering::Equal,
            Field::Size => a.info.size.cmp(&b.info.size),
            Field::Time => a.info.modified.cmp(&b.info.modified),
        }
        .then_with(|| natural(&a.key, &b.key))
        .then_with(|| a.info.name.cmp(&b.info.name))
        .then_with(|| a.info.path.cmp(&b.info.path));
        if self.descending {
            order.reverse()
        } else {
            order
        }
    }
}

struct Head {
    entry: Entry,
    run: usize,
    sort: Sort,
}
impl PartialEq for Head {
    /// 判断排序项是否等价。
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}
impl Eq for Head {}
impl PartialOrd for Head {
    /// 复用完整排序规则比较两项。
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Head {
    /// 确定归并堆中条目的先后次序。
    fn cmp(&self, other: &Self) -> Ordering {
        self.sort
            .compare(&other.entry, &self.entry)
            .then_with(|| other.run.cmp(&self.run))
    }
}

/// 检测索引任务是否已被取消。
fn check_cancelled(cancelled: &AtomicBool) -> Result<(), String> {
    if cancelled.load(AtomicOrdering::Relaxed) {
        Err("Directory indexing cancelled".into())
    } else {
        Ok(())
    }
}

/// 从索引文件读取单条记录。
fn read_entry(reader: &mut impl BufRead) -> Result<Option<Entry>, String> {
    let mut line = String::new();
    if reader.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
        return Ok(None);
    }
    serde_json::from_str(&line)
        .map(|mut entry: Entry| {
            entry.key = entry.info.name.to_lowercase();
            entry
        })
        .map(Some)
        .map_err(|e| e.to_string())
}

/// 将目录项写入索引流。
fn write_entry(writer: &mut impl Write, info: &Entry) -> Result<u64, String> {
    let record = serde_json::to_vec(info).map_err(|e| e.to_string())?;
    writer
        .write_all(&record)
        .and_then(|()| writer.write_all(b"\n"))
        .map_err(|e| e.to_string())?;
    Ok(record.len() as u64 + 1)
}

/// 排序并写出一批目录记录。
fn write_chunk(path: &Path, chunk: &mut Vec<Entry>, sort: Sort) -> Result<(), String> {
    chunk.sort_unstable_by(|a, b| sort.compare(a, b));
    let mut writer = BufWriter::new(File::create(path).map_err(|e| e.to_string())?);
    for entry in chunk.drain(..) {
        write_entry(&mut writer, &entry)?;
    }
    writer.flush().map_err(|e| e.to_string())
}

/// 归并已排序的临时分块。
fn merge(
    runs: &[PathBuf],
    output: &Path,
    sort: Sort,
    cancelled: &AtomicBool,
) -> Result<(), String> {
    let mut readers = runs
        .iter()
        .map(|path| File::open(path).map(BufReader::new))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let mut heap = BinaryHeap::new();
    for (run, reader) in readers.iter_mut().enumerate() {
        if let Some(entry) = read_entry(reader)? {
            heap.push(Head { entry, run, sort });
        }
    }
    let mut writer = BufWriter::new(File::create(output).map_err(|e| e.to_string())?);
    while let Some(Head { entry, run, .. }) = heap.pop() {
        check_cancelled(cancelled)?;
        write_entry(&mut writer, &entry)?;
        if let Some(entry) = read_entry(&mut readers[run])? {
            heap.push(Head { entry, run, sort });
        }
    }
    writer.flush().map_err(|e| e.to_string())
}

/// 为目录构建可分页查询的索引。
fn build(
    cache: &Path,
    entries: impl Iterator<Item = Result<FileInfo, String>>,
    sort: Sort,
    cancelled: &AtomicBool,
) -> Result<Snapshot, String> {
    check_cancelled(cancelled)?;
    let directory = fs::create_dir_all(cache)
        .and_then(|()| tempfile::Builder::new().prefix("index-").tempdir_in(cache))
        .map_err(|error| {
            format!(
                "Could not create directory index in {}: {error}",
                cache.display()
            )
        })?;
    let mut runs = Vec::new();
    let mut chunk = Vec::with_capacity(CHUNK_SIZE);
    for info in entries {
        check_cancelled(cancelled)?;
        chunk.push(Entry::new(info?));
        if chunk.len() == CHUNK_SIZE {
            let path = directory.path().join(format!("run-{}", runs.len()));
            write_chunk(&path, &mut chunk, sort)?;
            runs.push(path);
        }
    }
    if !chunk.is_empty() {
        let path = directory.path().join(format!("run-{}", runs.len()));
        write_chunk(&path, &mut chunk, sort)?;
        runs.push(path);
    }
    let mut pass = 0;
    while runs.len() > 1 {
        let mut next = Vec::new();
        for (group, inputs) in runs.chunks(MERGE_WIDTH).enumerate() {
            check_cancelled(cancelled)?;
            let output = directory.path().join(format!("merge-{pass}-{group}"));
            merge(inputs, &output, sort, cancelled)?;
            for input in inputs {
                fs::remove_file(input).map_err(|e| e.to_string())?;
            }
            next.push(output);
        }
        runs = next;
        pass += 1;
    }
    let data = directory.path().join("data");
    if let Some(run) = runs.pop() {
        fs::rename(run, &data).map_err(|e| e.to_string())?;
    } else {
        File::create(&data).map_err(|e| e.to_string())?;
    }
    let mut reader = BufReader::new(File::open(&data).map_err(|e| e.to_string())?);
    let mut offsets =
        BufWriter::new(File::create(directory.path().join("offsets")).map_err(|e| e.to_string())?);
    let (mut offset, mut total) = (0u64, 0usize);
    let mut record = Vec::new();
    loop {
        check_cancelled(cancelled)?;
        record.clear();
        let bytes = reader
            .read_until(b'\n', &mut record)
            .map_err(|e| e.to_string())?;
        if bytes == 0 {
            break;
        }
        if total % PAGE_SIZE == 0 {
            offsets
                .write_all(&offset.to_le_bytes())
                .map_err(|e| e.to_string())?;
        }
        offset += bytes as u64;
        total += 1;
    }
    offsets.flush().map_err(|e| e.to_string())?;
    Ok(Snapshot { directory, total })
}

impl Snapshot {
    /// 查找指定文件在索引中的位置。
    fn locate(&self, path: &str, cancelled: &AtomicBool) -> Result<Option<usize>, String> {
        let mut reader = BufReader::new(
            File::open(self.directory.path().join("data")).map_err(|e| e.to_string())?,
        );
        let mut index = 0;
        while let Some(entry) = read_entry(&mut reader)? {
            check_cancelled(cancelled)?;
            if entry.info.path == path {
                return Ok(Some(index));
            }
            index += 1;
        }
        Ok(None)
    }

    /// 按页读取有上限的目录项。
    fn page(&self, offset: usize, limit: usize) -> Result<Vec<Entry>, String> {
        let count = limit.min(PAGE_SIZE).min(self.total.saturating_sub(offset));
        if count == 0 {
            return Ok(Vec::new());
        }
        let mut offsets =
            File::open(self.directory.path().join("offsets")).map_err(|e| e.to_string())?;
        offsets
            .seek(SeekFrom::Start((offset / PAGE_SIZE * 8) as u64))
            .map_err(|e| e.to_string())?;
        let mut bytes = [0u8; 8];
        offsets.read_exact(&mut bytes).map_err(|e| e.to_string())?;
        let mut reader = BufReader::new(
            File::open(self.directory.path().join("data")).map_err(|e| e.to_string())?,
        );
        reader
            .seek(SeekFrom::Start(u64::from_le_bytes(bytes)))
            .map_err(|e| e.to_string())?;
        for _ in 0..offset % PAGE_SIZE {
            read_entry(&mut reader)?;
        }
        let mut result = Vec::with_capacity(count);
        for _ in 0..count {
            if let Some(entry) = read_entry(&mut reader)? {
                result.push(entry);
            }
        }
        Ok(result)
    }
}

/// 收集目录列表所需的文件信息。
fn directory_entries(
    path: &Path,
) -> Result<impl Iterator<Item = Result<FileInfo, String>>, String> {
    Ok(fs::read_dir(path)
        .map_err(|e| e.to_string())?
        .filter_map(|entry| {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => return Some(Err(error.to_string())),
            };
            // 无法读取元数据的条目也要保留，避免不可读目录从文件树中消失。
            let kind = entry.file_type().ok()?;
            let metadata = entry.metadata().ok();
            let modified = metadata
                .as_ref()
                .and_then(|metadata| metadata.modified().ok())
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .unwrap_or_default();
            Some(Ok(FileInfo {
                name: entry.file_name().to_string_lossy().into_owned(),
                path: entry.path().to_string_lossy().into_owned(),
                size: metadata.as_ref().map_or(0, fs::Metadata::len),
                is_file: metadata
                    .as_ref()
                    .map_or(kind.is_file(), fs::Metadata::is_file),
                is_dir: metadata
                    .as_ref()
                    .map_or(kind.is_dir(), fs::Metadata::is_dir),
                modified: modified.as_secs(),
                modified_ms: modified.as_millis() as u64,
            }))
        }))
}

/// 为指定作用域下的目录直接子项构建排序快照，返回索引标识、总数、页容量和规范路径。
/// 排序字段支持 name、size、time，顺序支持 asc、desc。新请求的代次须严格递增，会取消同一作用域的旧任务。
/// 排序参数无效、请求过期或目录及索引缓存读写失败时返回错误。
#[tauri::command]
pub(crate) async fn open_directory_index(
    _app: AppHandle,
    id: String,
    generation: u64,
    dir_path: String,
    sort_by: String,
    sort_order: String,
    scope: Option<String>,
) -> Result<IndexInfo, String> {
    let sort = Sort {
        field: match sort_by.as_str() {
            "name" => Field::Name,
            "size" => Field::Size,
            "time" => Field::Time,
            _ => return Err("Invalid directory sort field".into()),
        },
        descending: match sort_order.as_str() {
            "asc" => false,
            "desc" => true,
            _ => return Err("Invalid directory sort order".into()),
        },
    };
    #[cfg(all(windows, debug_assertions))]
    let cache = crate::development_cache_dir().join("directory-index");
    #[cfg(not(all(windows, debug_assertions)))]
    let cache = _app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("directory-index");
    let cancelled = Arc::new(AtomicBool::new(false));
    let scope = scope.unwrap_or_default();
    {
        let mut active = ACTIVE.lock().map_err(|e| e.to_string())?;
        active.entry(scope.clone()).or_default().begin(
            generation,
            id.clone(),
            cancelled.clone(),
        )?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _build = BUILD_LOCK.lock().map_err(|e| e.to_string())?;
        check_cancelled(&cancelled)?;
        let snapshot = Arc::new(build(
            &cache,
            directory_entries(Path::new(&dir_path))?,
            sort,
            &cancelled,
        )?);
        let mut active = ACTIVE.lock().map_err(|e| e.to_string())?;
        check_cancelled(&cancelled)?;
        let job = active
            .get_mut(&scope)
            .and_then(|state| state.job.as_mut())
            .filter(|job| job.id == id)
            .ok_or("Directory index expired")?;
        let result = IndexInfo {
            id,
            total: snapshot.total,
            page_size: PAGE_SIZE,
            canonical_path: fs::canonicalize(&dir_path)
                .map_err(|error| error.to_string())?
                .to_string_lossy()
                .into_owned(),
        };
        job.snapshot = Some(snapshot);
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 按从零起算的条目偏移读取指定索引，每次最多返回一页，超出末尾时返回空列表。
/// 作用域和索引标识必须与打开时一致，快照尚未就绪或已被替换时返回过期错误。
#[tauri::command]
pub(crate) async fn read_directory_page(
    id: String,
    offset: usize,
    limit: usize,
    scope: Option<String>,
) -> Result<Vec<Entry>, String> {
    let snapshot = ACTIVE
        .lock()
        .map_err(|e| e.to_string())?
        .get(&scope.unwrap_or_default())
        .and_then(|state| state.job.as_ref())
        .filter(|job| job.id == id)
        .and_then(|job| job.snapshot.clone())
        .ok_or("Directory index expired")?;
    tauri::async_runtime::spawn_blocking(move || snapshot.page(offset, limit))
        .await
        .map_err(|e| e.to_string())?
}

/// 在排序快照中按完整路径字符串精确查找，返回从零起算的条目位置，便于直接跳转到对应页。
/// 未找到时返回 None。索引过期、扫描被取消或快照读取失败时返回错误。
#[tauri::command]
pub(crate) async fn locate_directory_entry(
    id: String,
    path: String,
    scope: Option<String>,
) -> Result<Option<usize>, String> {
    let (snapshot, cancelled) = {
        let active = ACTIVE.lock().map_err(|e| e.to_string())?;
        let job = active
            .get(&scope.unwrap_or_default())
            .and_then(|state| state.job.as_ref())
            .filter(|job| job.id == id)
            .ok_or("Directory index expired")?;
        (
            job.snapshot.clone().ok_or("Directory index expired")?,
            job.cancelled.clone(),
        )
    };
    tauri::async_runtime::spawn_blocking(move || snapshot.locate(&path, &cancelled))
        .await
        .map_err(|e| e.to_string())?
}

/// 关闭指定作用域的索引并取消仍在执行的构建。忽略旧代次及同代不同标识的请求。
/// 即使关闭先于对应的打开命令到达，也会保留较新的代次以阻止过期结果重新生效。
#[tauri::command]
pub(crate) fn close_directory_index(
    id: String,
    generation: u64,
    scope: Option<String>,
) -> Result<(), String> {
    let mut active = ACTIVE.lock().map_err(|e| e.to_string())?;
    active
        .entry(scope.unwrap_or_default())
        .or_default()
        .close(generation, &id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 创建用于目录索引测试的文件树。
    fn fixture() -> TempDir {
        let parent = Path::new(env!("CARGO_MANIFEST_DIR")).join("target");
        fs::create_dir_all(&parent).unwrap();
        tempfile::tempdir_in(parent).unwrap()
    }

    /// 验证展开前就能获知子目录状态。
    #[test]
    fn parent_snapshot_contains_child_directory_states_before_expanding_children() {
        let root = fixture();
        let source = root.path().join("documents");
        let cache = root.path().join("cache");
        fs::create_dir(&source).unwrap();
        let empty = source.join("empty");
        let full = source.join("full");
        fs::create_dir(&empty).unwrap();
        fs::create_dir(&full).unwrap();
        fs::write(full.join("child.txt"), "one").unwrap();
        let snapshot = build(
            &cache,
            directory_entries(&source).unwrap(),
            name_sort(),
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(snapshot.directory.path().parent(), Some(cache.as_path()));
        let entries = snapshot.page(0, PAGE_SIZE).unwrap();
        assert_eq!(entries[0].name, "empty");
        assert_eq!(entries[0].directory_state.as_deref(), Some("empty"));
        assert_eq!(entries[1].directory_state.as_deref(), Some("readable"));
        let json = serde_json::to_value(&entries[0]).unwrap();
        assert_eq!(json["directoryState"], "empty");
        assert_eq!(json["is_dir"], true);
        assert!(json.get("key").is_none());
        let (state, error) = inspect_directory(&root.path().join("unavailable"));
        assert_eq!(state, "unreadable");
        assert!(error.is_some());
    }
    /// 验证项目子目录不会使上级索引失效。
    #[test]
    fn project_children_do_not_invalidate_parent_or_file_browser() {
        let mut scopes = HashMap::<String, IndexState>::new();
        let root = Arc::new(AtomicBool::new(false));
        let child = Arc::new(AtomicBool::new(false));
        scopes
            .entry(String::new())
            .or_default()
            .begin(10, "root".into(), root.clone())
            .unwrap();
        scopes
            .entry("src".into())
            .or_default()
            .begin(20, "child".into(), child.clone())
            .unwrap();
        scopes.get_mut("src").unwrap().close(20, "child");
        assert!(child.load(AtomicOrdering::Relaxed));
        assert!(!root.load(AtomicOrdering::Relaxed));
        assert_eq!(scopes.get("").unwrap().job.as_ref().unwrap().id, "root");
    }
    /// 验证乱序请求无法替换较新的目录。
    #[test]
    fn out_of_order_opens_and_closes_cannot_replace_a_newer_directory() {
        let mut state = IndexState::default();
        let current = Arc::new(AtomicBool::new(false));
        state.begin(20, "new".into(), current.clone()).unwrap();
        assert!(state
            .begin(10, "old".into(), Arc::new(AtomicBool::new(false)))
            .is_err());
        state.close(10, "old");
        assert!(!current.load(AtomicOrdering::Relaxed));
        state.close(30, "closed-before-open");
        assert!(current.load(AtomicOrdering::Relaxed));
        assert!(state
            .begin(
                30,
                "closed-before-open".into(),
                Arc::new(AtomicBool::new(false))
            )
            .is_err());
        assert!(state.job.is_none());
    }
    /// 构造参与排序的测试条目。
    fn entry(number: usize) -> FileInfo {
        FileInfo {
            name: format!("note{number}.md"),
            path: format!("/notes/note{number}.md"),
            size: number as u64,
            is_file: true,
            is_dir: false,
            modified: number as u64,
            modified_ms: number as u64 * 1000,
        }
    }
    /// 创建按名称排序的测试条件。
    fn name_sort() -> Sort {
        Sort {
            field: Field::Name,
            descending: false,
        }
    }

    /// 验证正反排序均保持目录优先和自然顺序。
    #[test]
    fn natural_names_and_folders_first_in_both_directions() {
        assert_eq!(natural("note2", "note10"), Ordering::Less);
        assert_eq!(
            natural("n999999999999999999999", "n1000000000000000000000"),
            Ordering::Less
        );
        let mut folder = entry(99);
        let cache = fixture();
        folder.is_dir = true;
        folder.is_file = false;
        for descending in [false, true] {
            let sort = Sort {
                descending,
                ..name_sort()
            };
            let snapshot = build(
                cache.path(),
                vec![Ok(entry(10)), Ok(folder.clone()), Ok(entry(2))].into_iter(),
                sort,
                &AtomicBool::new(false),
            )
            .unwrap();
            let rows = snapshot.page(0, PAGE_SIZE).unwrap();
            assert!(rows[0].is_dir);
            assert_eq!(rows[1].size, if descending { 10 } else { 2 });
        }
    }

    /// 验证多轮外排后的随机访问和分页上限。
    #[test]
    fn external_sort_multiple_passes_random_access_and_page_limit() {
        let count = CHUNK_SIZE * (MERGE_WIDTH + 1) + 17;
        let cache = fixture();
        let snapshot = build(
            cache.path(),
            (0..count).rev().map(|n| Ok(entry(n))),
            name_sort(),
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(snapshot.total, count);
        for start in [0, PAGE_SIZE - 1, count / 2, count - 2, count, usize::MAX] {
            let rows = snapshot.page(start, usize::MAX).unwrap();
            assert_eq!(rows.len(), PAGE_SIZE.min(count.saturating_sub(start)));
            for (index, row) in rows.iter().enumerate() {
                assert_eq!(row.name, format!("note{}.md", start + index));
            }
        }
        let path = snapshot.directory.path().to_owned();
        drop(snapshot);
        assert!(!path.exists());
    }

    /// 覆盖空目录、取消操作和元数据排序。
    #[test]
    fn empty_cancelled_and_metadata_sorts() {
        let cache = fixture();
        assert_eq!(
            build(
                cache.path(),
                std::iter::empty(),
                name_sort(),
                &AtomicBool::new(false)
            )
            .unwrap()
            .total,
            0
        );
        assert!(build(
            cache.path(),
            (0..10).map(|n| Ok(entry(n))),
            name_sort(),
            &AtomicBool::new(true)
        )
        .is_err());
        for field in [Field::Size, Field::Time] {
            let snapshot = build(
                cache.path(),
                (0..10).map(|n| Ok(entry(n))),
                Sort {
                    field,
                    descending: true,
                },
                &AtomicBool::new(false),
            )
            .unwrap();
            assert_eq!(snapshot.page(0, 1).unwrap()[0].size, 9);
        }
    }

    /// 验证跨页定位和取消行为。
    #[test]
    fn locates_off_page_results_and_honors_cancellation() {
        let cache = fixture();
        let snapshot = build(
            cache.path(),
            (0..1000).map(|n| Ok(entry(n))),
            name_sort(),
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(
            snapshot
                .locate("/notes/note999.md", &AtomicBool::new(false))
                .unwrap(),
            Some(999)
        );
        assert_eq!(
            snapshot
                .locate("/notes/missing.md", &AtomicBool::new(false))
                .unwrap(),
            None
        );
        assert!(snapshot
            .locate("/notes/note999.md", &AtomicBool::new(true))
            .is_err());
    }
}
