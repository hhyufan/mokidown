use crate::script_runner::ProcessTree;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex};
use std::thread;
use tauri::{ipc::Channel, Manager, WebviewWindow};

static TERMINALS: LazyLock<Mutex<HashMap<String, Arc<Session>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

struct Session {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    process_tree: ProcessTree,
}

/// 发给前端终端的原始数据或退出事件。输出保留字节序列，退出码可能不可用。
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TerminalEvent {
    Data { bytes: Vec<u8> },
    Exit { code: Option<u32> },
}

/// 限制终端命令的调用窗口。
fn check_window(window: &WebviewWindow) -> Result<(), String> {
    (window.label() == "main")
        .then_some(())
        .ok_or_else(|| "The terminal is only available in the main editor".into())
}

/// 换算伪终端的行列尺寸。
fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.clamp(2, 1000),
        rows: rows.clamp(1, 1000),
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// 选择可用的命令解释器。
fn shell() -> CommandBuilder {
    #[cfg(windows)]
    let mut command = {
        let program = std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .map(|root| root.join("System32/WindowsPowerShell/v1.0/powershell.exe"))
            .filter(|path| path.is_file())
            .unwrap_or_else(|| PathBuf::from("powershell.exe"));
        let mut shell = CommandBuilder::new(program);
        shell.arg("-NoLogo");
        shell
    };
    #[cfg(not(windows))]
    let mut command = CommandBuilder::new_default_prog();
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    command
}

/// 把子进程纳入统一回收范围。
fn attach_tree(child: &(dyn Child + Send + Sync)) -> Result<ProcessTree, String> {
    #[cfg(windows)]
    {
        let handle = child
            .as_raw_handle()
            .ok_or("Terminal process has no handle")?;
        ProcessTree::attach_handle(handle as isize)
    }
    #[cfg(not(windows))]
    {
        let pid = child
            .process_id()
            .ok_or("Terminal process has no process ID")?;
        Ok(ProcessTree::for_process_group(pid))
    }
}

/// 从注册表取出并移除会话。
fn take_session(id: &str) -> Option<Arc<Session>> {
    TERMINALS.lock().unwrap().remove(id)
}

/// 查找仍然有效的终端会话。
fn session(id: &str) -> Result<Arc<Session>, String> {
    TERMINALS
        .lock()
        .unwrap()
        .get(id)
        .cloned()
        .ok_or_else(|| "Terminal session has ended".into())
}

/// 启动伪终端并接收输出。
fn start(
    id: String,
    cwd: Option<PathBuf>,
    dimensions: PtySize,
    mut command: CommandBuilder,
    events: impl Fn(TerminalEvent) -> bool + Clone + Send + 'static,
) -> Result<(), String> {
    let mut sessions = TERMINALS.lock().unwrap();
    if sessions.contains_key(&id) {
        return Err("This terminal session is already open".into());
    }
    if sessions.len() >= 16 {
        return Err("Close an existing terminal before opening another directory".into());
    }
    let pair = native_pty_system()
        .openpty(dimensions)
        .map_err(|error| error.to_string())?;
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| error.to_string())?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|error| error.to_string())?;
    if let Some(cwd) = cwd {
        command.cwd(cwd);
    }
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|error| error.to_string())?;
    drop(pair.slave);
    let process_tree = match attach_tree(&*child) {
        Ok(tree) => tree,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
    };
    sessions.insert(
        id.clone(),
        Arc::new(Session {
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            process_tree,
        }),
    );
    drop(sessions);

    let output = events.clone();
    let output_id = id.clone();
    let drain = thread::spawn(move || {
        let mut bytes = [0; 8192];
        let mut connected = true;
        loop {
            let count = match reader.read(&mut bytes) {
                Ok(0) => break,
                Ok(count) => count,
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            };
            if connected
                && !output(TerminalEvent::Data {
                    bytes: bytes[..count].to_vec(),
                })
            {
                connected = false;
                // 关闭 ConPTY 可能要等待剩余输出读完，因此在另一线程中关闭。
                let id = output_id.clone();
                thread::spawn(move || close(&id));
            }
        }
    });
    thread::spawn(move || {
        let code = child.wait().ok().map(|status| status.exit_code());
        // 关闭主端后继续读到输出管道关闭，确保最后一条命令的输出先于退出通知到达。
        close(&id);
        let _ = drain.join();
        events(TerminalEvent::Exit { code });
    });
    Ok(())
}

/// 关闭终端并释放子进程。
fn close(id: &str) {
    if let Some(session) = take_session(id) {
        session.process_tree.terminate();
    }
}

/// 清空终端登记表，释放锁后逐个终止会话所属的进程树。
pub fn stop_all() {
    let sessions = std::mem::take(&mut *TERMINALS.lock().unwrap());
    for session in sessions.into_values() {
        session.process_tree.terminate();
    }
}

/// 为主编辑器启动交互式终端，按事件通道发送原始输出字节和退出状态。
/// 工作目录须是已存在的绝对目录，否则尝试使用用户主目录。会话标识不得重复，最多同时打开 16 个终端。
#[tauri::command]
pub async fn terminal_start(
    window: WebviewWindow,
    id: String,
    cwd: Option<PathBuf>,
    cols: u16,
    rows: u16,
    events: Channel<TerminalEvent>,
) -> Result<(), String> {
    check_window(&window)?;
    let home = window.path().home_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        let cwd = cwd
            .filter(|path| path.is_absolute() && path.is_dir())
            .or(home);
        start(id, cwd, size(cols, rows), shell(), move |event| {
            events.send(event).is_ok()
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 将主编辑器传入的文本按 UTF-8 原样写入终端，保留控制字符。单次超过 1 MiB 或会话已结束时返回错误。
#[tauri::command]
pub async fn terminal_write(window: WebviewWindow, id: String, data: String) -> Result<(), String> {
    check_window(&window)?;
    if data.len() > 1024 * 1024 {
        return Err("Terminal input exceeds 1 MiB".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        session(&id)?
            .writer
            .lock()
            .unwrap()
            .write_all(data.as_bytes())
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 按字符网格调整主编辑器终端的尺寸，列数限制在 2 至 1000，行数限制在 1 至 1000。会话已结束时返回错误。
#[tauri::command]
pub async fn terminal_resize(
    window: WebviewWindow,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    check_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        session(&id)?
            .master
            .lock()
            .unwrap()
            .resize(size(cols, rows))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 仅允许主编辑器移除终端会话并请求终止整棵进程树。重复关闭已结束的会话仍返回成功。
#[tauri::command]
pub async fn terminal_close(window: WebviewWindow, id: String) -> Result<(), String> {
    check_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || close(&id))
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    /// 验证输入、缩放和退出时的输出排空。
    #[test]
    fn shell_accepts_input_resizes_and_drains_output_on_exit() {
        struct Shutdown;
        impl Drop for Shutdown {
            /// 释放会话拥有的系统资源。
            fn drop(&mut self) {
                stop_all();
            }
        }
        let _shutdown = Shutdown;
        let (send, receive) = mpsc::channel();
        let id = "terminal-smoke";
        #[cfg(windows)]
        let mut command = shell();
        #[cfg(windows)]
        command.args([
            "-NoProfile",
            "-NoExit",
            "-Command",
            "function prompt { 'moki-ready>' }",
        ]);
        #[cfg(not(windows))]
        let command = {
            let mut command = CommandBuilder::new("/bin/sh");
            command.arg("-i");
            command.env("PS1", "moki-ready>");
            command
        };
        start(id.into(), None, size(80, 24), command, move |event| {
            send.send(event).is_ok()
        })
        .unwrap();
        let current = session(id).unwrap();
        let timeout = Duration::from_secs(20);
        let expires_at = Instant::now() + timeout;
        let mut output = Vec::new();
        let mut answered_cursor = false;
        // 等交互式 shell 完成初始化并显示提示符后再发送输入。
        loop {
            match receive
                .recv_timeout(expires_at.saturating_duration_since(Instant::now()))
                .unwrap_or_else(|error| {
                    panic!(
                        "interactive shell did not show a prompt ({error}), received {} bytes",
                        output.len()
                    )
                }) {
                TerminalEvent::Data { bytes } => {
                    output.extend(bytes);
                    if !answered_cursor && output.windows(4).any(|bytes| bytes == b"\x1b[6n") {
                        // ConPTY 会等待终端报告初始光标位置。
                        // 应用中由 xterm 自动应答，这里由测试代为回复。
                        current
                            .writer
                            .lock()
                            .unwrap()
                            .write_all(b"\x1b[1;1R")
                            .unwrap();
                        answered_cursor = true;
                    }
                    let prompt = String::from_utf8_lossy(&output);
                    if prompt.contains("moki-ready>") {
                        break;
                    }
                }
                TerminalEvent::Exit { code } => {
                    panic!("interactive shell exited during startup: {code:?}")
                }
            }
        }
        current.master.lock().unwrap().resize(size(90, 30)).unwrap();
        assert_eq!(current.master.lock().unwrap().get_size().unwrap().rows, 30);
        let command = if cfg!(windows) {
            "Write-Output ('Moki'+'TerminalReady'); exit\r"
        } else {
            "printf '%s%s\\n' Moki TerminalReady; exit\r"
        };
        current
            .writer
            .lock()
            .unwrap()
            .write_all(command.as_bytes())
            .unwrap();
        drop(current);

        let expires_at = Instant::now() + timeout;
        loop {
            match receive
                .recv_timeout(expires_at.saturating_duration_since(Instant::now()))
                .unwrap_or_else(|error| {
                    panic!(
                        "terminal did not shut down ({error}), command output received: {}",
                        String::from_utf8_lossy(&output).contains("MokiTerminalReady")
                    )
                }) {
                TerminalEvent::Data { bytes } => output.extend(bytes),
                TerminalEvent::Exit { code } => {
                    assert_eq!(code, Some(0));
                    break;
                }
            }
        }
        assert!(String::from_utf8_lossy(&output).contains("MokiTerminalReady"));
        assert!(session(id).is_err());
    }
}
