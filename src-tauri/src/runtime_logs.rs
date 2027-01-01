use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
#[cfg(not(test))]
use std::io::Write;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

const CAPACITY: usize = 200;
const REPEAT_WINDOW_MS: u64 = 5_000;
const FETCH_WARNING_WINDOW_MS: u64 = 120_000;
static LOGGER: RuntimeLogger = RuntimeLogger(Mutex::new(VecDeque::new()));
static SHARED_LOGS: Mutex<SharedLogs> = Mutex::new(SharedLogs {
    version: 0,
    native_cursor: 0,
    entries: Vec::new(),
});

/// 窗口之间同步的日志项，保留重复次数，来自原生层时可携带原始记录编号。
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SharedLogEntry {
    id: String,
    timestamp: u64,
    level: String,
    source: String,
    message: String,
    #[serde(default)]
    stack: String,
    #[serde(default)]
    detail: String,
    #[serde(default = "one")]
    count: u64,
    native_id: Option<u64>,
}

/// 构造单条日志记录。
fn one() -> u64 {
    1
}

struct SharedLogs {
    version: u64,
    native_cursor: u64,
    entries: Vec<SharedLogEntry>,
}

/// 一次读取的共享日志列表和版本号，供窗口判断是否需要更新。
#[derive(Clone, Serialize)]
pub(crate) struct SharedLogSnapshot {
    version: u64,
    entries: Vec<SharedLogEntry>,
}

impl SharedLogs {
    /// 复制当前日志缓冲内容。
    fn snapshot(&self) -> SharedLogSnapshot {
        SharedLogSnapshot {
            version: self.version,
            entries: self.entries.clone(),
        }
    }

    /// 将日志追加到有界缓冲。
    fn record(&mut self, mut entry: SharedLogEntry) {
        if let Some(id) = entry.native_id {
            // 多个 WebView 轮询同一条原生日志，只接收一次；清空后也不重放。
            if id <= self.native_cursor {
                return;
            }
            self.native_cursor = id;
        }
        if self.entries.iter().any(|old| old.id == entry.id) {
            return;
        }
        entry.message = entry.message.chars().take(4096).collect();
        entry.stack = entry.stack.chars().take(10000).collect();
        entry.detail = entry.detail.chars().take(1024).collect();
        entry.source = entry.source.chars().take(160).collect();
        entry.id = entry.id.chars().take(160).collect();
        entry.count = 1;
        // 与 WebView 的 runtimeLogs.js 一致，后台网络重试保留次数，不合并不同操作。
        let window_ms = if entry.level == "warning"
            && entry.source == "WebView"
            && entry.message == "Failed to fetch"
        {
            FETCH_WARNING_WINDOW_MS
        } else {
            REPEAT_WINDOW_MS
        };
        if let Some(index) = self.entries.iter().position(|old| {
            old.message == entry.message
                && old.level == entry.level
                && old.source == entry.source
                && old.detail == entry.detail
                && old.timestamp.abs_diff(entry.timestamp) <= window_ms
        }) {
            let old = self.entries.remove(index);
            entry.id = old.id;
            entry.count = old.count.saturating_add(1);
            if entry.stack.is_empty() {
                entry.stack = old.stack;
            }
        }
        self.entries.insert(0, entry);
        self.entries.truncate(CAPACITY);
        self.version += 1;
    }
}

/// 返回所有窗口共享的日志快照及版本号，最新记录在前，最多保留 200 条。
#[tauri::command]
pub(crate) fn shared_runtime_logs() -> SharedLogSnapshot {
    SHARED_LOGS.lock().unwrap().snapshot()
}

/// 去除重复上报，按来源和详情归并短期重复日志，向各窗口广播快照并返回给调用方。
#[tauri::command]
pub(crate) fn record_runtime_log(app: AppHandle, entry: SharedLogEntry) -> SharedLogSnapshot {
    let snapshot = {
        let mut logs = SHARED_LOGS.lock().unwrap();
        logs.record(entry);
        logs.snapshot()
    };
    // 广播必须在释放日志锁之后，避免窗口线程与日志写入互相等待。
    let _ = app.emit("runtime-logs:changed", &snapshot);
    snapshot
}

/// 清空共享日志并广播新版本，保留原生日志游标以免下次轮询重放旧记录。
#[tauri::command]
pub(crate) fn clear_runtime_logs(app: AppHandle) -> SharedLogSnapshot {
    let snapshot = {
        let mut logs = SHARED_LOGS.lock().unwrap();
        logs.entries.clear();
        logs.version += 1;
        logs.snapshot()
    };
    let _ = app.emit("runtime-logs:changed", &snapshot);
    snapshot
}

/// 原生层产生的日志项，记录序号、时间、级别、消息和来源模块。
#[derive(Clone, Serialize)]
pub(crate) struct NativeLogEntry {
    id: u64,
    timestamp: u64,
    level: &'static str,
    message: String,
    target: String,
}

struct RuntimeLogger(Mutex<VecDeque<NativeLogEntry>>);

impl log::Log for RuntimeLogger {
    /// 筛选需要保留的日志级别。
    fn enabled(&self, metadata: &log::Metadata<'_>) -> bool {
        metadata.level() <= log::Level::Warn
    }

    /// 接收运行时日志并记录有效内容。
    fn log(&self, record: &log::Record<'_>) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let message: String = record.args().to_string().chars().take(4096).collect();
        // Chromium 在 ResizeObserver 回调改布局时给出的良性循环警告，不是应用错误。
        if message.contains("ResizeObserver loop") {
            return;
        }
        let target = record.target();
        #[cfg(not(test))]
        let _ = writeln!(std::io::stderr().lock(), "[{target}] {message}");
        let mut entries = self.0.lock().unwrap_or_else(|error| error.into_inner());
        let id = entries.back().map_or(1, |last| last.id + 1);
        if entries.len() >= CAPACITY {
            entries.pop_front();
        }
        entries.push_back(NativeLogEntry {
            id,
            timestamp: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            level: if record.level() == log::Level::Error {
                "error"
            } else {
                "warning"
            },
            message,
            target: target.chars().take(160).collect(),
        });
    }

    /// 满足日志接口的同步刷新约定。
    fn flush(&self) {}
}

/// 尝试安装进程级日志记录器，只收集警告和错误。若已有记录器则保留原有配置。
pub(crate) fn init() {
    if log::set_logger(&LOGGER).is_ok() {
        log::set_max_level(log::LevelFilter::Warn);
    }
}

/// 按编号递增顺序返回游标之后仍在缓冲区里的原生日志。传入 0 可读取全部留存记录。
#[tauri::command]
pub(crate) fn read_runtime_logs(after: u64) -> Vec<NativeLogEntry> {
    LOGGER
        .0
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .iter()
        .filter(|entry| entry.id > after)
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use log::{Level, Log, Record};

    /// 模拟两个窗口重试相同服务，保留每项独立操作及超过两分钟后再次出现的警告。
    #[test]
    fn groups_webview_retries_without_hiding_other_operations() {
        let mut logs = SharedLogs {
            version: 0,
            native_cursor: 0,
            entries: Vec::new(),
        };
        let warning = SharedLogEntry {
            id: "first".into(),
            timestamp: 0,
            level: "warning".into(),
            source: "WebView".into(),
            message: "Failed to fetch".into(),
            stack: String::new(),
            detail: "catalog".into(),
            count: 1,
            native_id: None,
        };
        logs.record(warning.clone());
        logs.record(SharedLogEntry {
            id: "retry".into(),
            timestamp: 65_000,
            ..warning.clone()
        });
        assert_eq!(logs.entries.len(), 1);
        assert_eq!(logs.entries[0].count, 2);
        assert_eq!(logs.entries[0].id, "first");
        for (id, source, detail, level, timestamp) in [
            ("other", "WebView", "image", "warning", 65_000),
            ("native", "Tauri", "catalog", "warning", 65_000),
            ("error", "WebView", "catalog", "error", 65_000),
            ("error-2", "WebView", "catalog", "error", 85_000),
            ("later", "WebView", "catalog", "warning", 185_001),
        ] {
            logs.record(SharedLogEntry {
                id: id.into(),
                source: source.into(),
                detail: detail.into(),
                level: level.into(),
                timestamp,
                ..warning.clone()
            });
        }
        assert_eq!(logs.entries.len(), 6);
    }

    /// 验证环形缓冲只保留有限的警告与错误。
    #[test]
    fn captures_warnings_and_errors_in_a_bounded_ring() {
        let logger = RuntimeLogger(Mutex::new(VecDeque::new()));
        logger.log(
            &Record::builder()
                .level(Level::Info)
                .args(format_args!("skip"))
                .build(),
        );
        for _ in 0..=CAPACITY {
            logger.log(
                &Record::builder()
                    .level(Level::Warn)
                    .args(format_args!("warning"))
                    .build(),
            );
        }
        logger.log(
            &Record::builder()
                .level(Level::Error)
                .args(format_args!("error"))
                .build(),
        );
        let entries = logger.0.lock().unwrap();
        assert_eq!(entries.len(), CAPACITY);
        assert_eq!(entries.front().unwrap().id, 3);
        assert_eq!(entries.back().unwrap().level, "error");
    }
}
