pub(crate) mod editor_moves;

use crate::{process, text_file};
use base64::{engine::general_purpose, Engine as _};
use serde::{Deserialize, Serialize};
use std::{
    cmp::Reverse,
    collections::HashSet,
    env,
    ffi::OsString,
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
    process::{Command, Output, Stdio},
};

/// 需要检查的变动层，区分已暂存的索引与工作区文件。
#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Layer {
    Index,
    Worktree,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Change {
    path: String,
    old_path: Option<String>,
    code: char,
    layer: Layer,
    /// 文件最后修改时间（Unix 毫秒），用于按时间连接变动文件。
    mtime: i64,
}

/// 当前 Git 可执行文件与版本信息，路径不属于仓库时不附带仓库状态。
#[derive(Serialize)]
pub(crate) struct Workspace {
    executable: PathBuf,
    version: String,
    repository: Option<Repository>,
}

#[derive(Serialize)]
struct Repository {
    root: PathBuf,
    branch: Option<String>,
    branches: Vec<String>,
    refs: Vec<String>,
    changes: Vec<Change>,
    /// remote.origin.url 解析出的 GitHub 页面地址；本地仓库为 None。
    github: Option<String>,
}

/// 文件差异视图的左右两份正文，具体版本由发起比较的操作决定。
#[derive(Serialize)]
pub(crate) struct Comparison {
    original: String,
    modified: String,
}

/// 定位可用的 Git 程序。
fn executable(configured: &str) -> Result<PathBuf, String> {
    let name = if cfg!(windows) { "git.exe" } else { "git" };
    let configured = configured.trim();
    if !configured.is_empty() {
        let path = PathBuf::from(configured);
        if !path.is_absolute() {
            return Err("gitPathMustBeAbsolute".into());
        }
        let path = if path.is_dir() { path.join(name) } else { path };
        #[cfg(windows)]
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        {
            return Err("gitNotFound".into());
        }
        return path
            .is_file()
            .then_some(path)
            .ok_or_else(|| "gitNotFound".into());
    }
    let search_path = env::var_os("PATH").unwrap_or_default();
    env::split_paths(&search_path)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(name))
        .chain(
            ["ProgramFiles", "ProgramFiles(x86)", "LocalAppData"]
                .into_iter()
                .filter_map(env::var_os)
                .map(|dir| PathBuf::from(dir).join("Git").join("cmd").join(name)),
        )
        .find(|path| path.is_file())
        .ok_or_else(|| "gitNotFound".into())
}

/// 执行仓库内的 Git 操作。
fn git<I, S>(exe: &Path, root: Option<&Path>, args: I) -> Result<Output, String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<std::ffi::OsStr>,
{
    git_command(exe, root)
        .args(args)
        .output()
        .map_err(|error| error.to_string())
}

/// 构造指定工作目录的 Git 命令。
fn git_command(exe: &Path, root: Option<&Path>) -> Command {
    let mut command = process::hidden(exe);
    command
        .stdin(Stdio::null())
        .args([
            "--no-pager",
            "--literal-pathspecs",
            "-c",
            "core.fsmonitor=false",
        ])
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_NO_LAZY_FETCH", "1");
    for key in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_COMMON_DIR",
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    ] {
        command.env_remove(key);
    }
    if let Some(root) = root {
        command.arg("-C").arg(root);
    }
    command
}

/// 取得成功命令的标准输出。
fn stdout(result: Output) -> Result<Vec<u8>, String> {
    if result.status.success() {
        Ok(result.stdout)
    } else {
        Err(String::from_utf8_lossy(&result.stderr).trim().to_owned())
    }
}

/// 当前目录位于某个 .git 里时，取它所属的工作树根。
fn worktree_root(directory: &Path) -> Option<&Path> {
    let mut current = Some(directory);
    while let Some(path) = current {
        if path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case(".git"))
        {
            return path.parent();
        }
        current = path.parent();
    }
    None
}

/// 定位工作区对应的仓库根路径。
fn repository_root(exe: &Path, directory: &str) -> Result<PathBuf, String> {
    let directory = Path::new(directory);
    // 打开 .git、.git/hooks 等位置时仍然属于外层工作树，不能把 .git 当根。
    let directory = worktree_root(directory).unwrap_or(directory);
    if !directory.is_absolute() || !directory.is_dir() {
        return Err("noRepository".into());
    }
    let result = git(exe, Some(directory), ["rev-parse", "--show-toplevel"])?;
    if !result.status.success()
        && String::from_utf8_lossy(&result.stderr).contains("not a git repository")
    {
        return Err("noRepository".into());
    }
    let root = String::from_utf8(stdout(result)?).map_err(|error| error.to_string())?;
    Ok(PathBuf::from(root.trim_end_matches(['\n', '\r'])))
}

/// 识别 GitHub 远程仓库地址。
fn github_remote(executable: &Path, root: &Path) -> Option<String> {
    let output = git(
        executable,
        Some(root),
        ["config", "--get", "remote.origin.url"],
    )
    .ok()?;
    if !output.status.success() {
        return None;
    }
    let remote = String::from_utf8_lossy(&output.stdout)
        .trim()
        .trim_end_matches(".git")
        .to_string();
    let path = remote
        .strip_prefix("git@github.com:")
        .or_else(|| remote.strip_prefix("https://github.com/"))
        .or_else(|| remote.strip_prefix("http://github.com/"))?;
    Some(format!("https://github.com/{path}"))
}

/// 读取暂存区与工作区变更。
fn changes(exe: &Path, root: &Path) -> Result<Vec<Change>, String> {
    let list = stdout(git(
        exe,
        Some(root),
        [
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=all",
            "--ignore-submodules=all",
        ],
    )?)?;
    let mut entries = parse_changes(&list)?;
    editor_moves::reconcile(root, &mut entries);
    Ok(entries)
}

/// 解析独立状态和重命名来源。
fn parse_changes(list: &[u8]) -> Result<Vec<Change>, String> {
    let mut entries = list
        .split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty());
    let mut changes = Vec::new();
    while let Some(entry) = entries.next() {
        let [index, working, b' ', path @ ..] = entry else {
            return Err("invalidGitStatus".into());
        };
        let path = String::from_utf8(path.to_vec()).map_err(|_| "invalidGitPath")?;
        let old_path = if [*index, *working]
            .iter()
            .any(|code| matches!(code, b'R' | b'C'))
        {
            let source = entries.next().ok_or("invalidGitStatus")?;
            Some(String::from_utf8(source.to_vec()).map_err(|_| "invalidGitPath")?)
        } else {
            None
        };
        if matches!(
            (*index, *working),
            (b'?', b'?') | (b'A', b'A') | (b'D', b'D') | (b'U', _) | (_, b'U')
        ) {
            changes.push(Change {
                path,
                old_path: None,
                code: if *index == b'?' { '?' } else { 'U' },
                layer: Layer::Worktree,
                mtime: 0,
            });
            continue;
        }
        for (layer, code) in [(Layer::Index, *index), (Layer::Worktree, *working)] {
            if code != b' ' && code != b'!' {
                changes.push(Change {
                    path: path.clone(),
                    old_path: matches!(code, b'R' | b'C')
                        .then(|| old_path.clone())
                        .flatten(),
                    code: char::from(code),
                    layer,
                    mtime: 0,
                });
            }
        }
    }
    Ok(changes)
}

/// 限制大小后读取原始对象字节。
fn blob_bytes(exe: &Path, root: &Path, spec: &str, limit: u64) -> Result<Option<Vec<u8>>, String> {
    let resolved = git(
        exe,
        Some(root),
        ["rev-parse", "--verify", "--end-of-options", spec],
    )?;
    if !resolved.status.success() {
        return Ok(None);
    }
    let id = String::from_utf8(stdout(resolved)?).map_err(|error| error.to_string())?;
    let id = id.trim();
    if !matches!(id.len(), 40 | 64) || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("invalidGitObject".into());
    }
    let size = stdout(git(exe, Some(root), ["cat-file", "-s", id])?)?;
    let size: u64 = String::from_utf8_lossy(&size)
        .trim()
        .parse()
        .map_err(|_| "invalidGitObject")?;
    if size > limit {
        return Err("comparisonTooLarge".into());
    }
    let bytes = stdout(git(exe, Some(root), ["cat-file", "blob", id])?)?;
    Ok(Some(bytes))
}

/// 将版本对象解码为可比较文本。
fn blob_text(
    exe: &Path,
    root: &Path,
    spec: &str,
) -> Result<Option<text_file::TextDocument>, String> {
    blob_bytes(exe, root, spec, text_file::MAX_TEXT_BYTES)?
        .map(|bytes| text_file::decode(&bytes, false).map_err(|error| error.kind.into()))
        .transpose()
}

/// 空引用表示暂存区，缺少的一侧（新增、删除）保留为 None。只允许仓库相对路径。
fn read_reference<T>(
    directory: &str,
    git_path: &str,
    path: &str,
    reference: Option<String>,
    read: impl FnOnce(&Path, &Path, &str) -> Result<T, String>,
) -> Result<T, String> {
    if path.is_empty()
        || !Path::new(path)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err("invalidGitPath".into());
    }
    let exe = executable(git_path)?;
    let root = repository_root(&exe, directory)?;
    let prefix = match reference {
        None => ":0".to_owned(),
        Some(value) if value == "HEAD" => value,
        Some(value) => commit(&exe, &root, &value)?,
    };
    read(&exe, &root, &format!("{prefix}:{path}"))
}

/// 读取暂存区或指定提交中的图片并以 Base64 返回，文件缺失时返回空值。
#[tauri::command]
pub(crate) async fn git_image_blob(
    directory: String,
    git_path: String,
    path: String,
    reference: Option<String>,
) -> Result<Option<String>, String> {
    background(move || {
        read_reference(
            &directory,
            &git_path,
            &path,
            reference,
            |exe, root, spec| {
                Ok(blob_bytes(exe, root, spec, 32 * 1024 * 1024)?
                    .map(|bytes| general_purpose::STANDARD.encode(bytes)))
            },
        )
    })
    .await
}

/// 文件已被还原、不再出现在 status 时，仍可刷新已打开对比的暂存区或 HEAD。
#[tauri::command]
pub(crate) async fn git_reference_text(
    directory: String,
    git_path: String,
    path: String,
    reference: Option<String>,
) -> Result<Option<String>, String> {
    background(move || {
        read_reference(
            &directory,
            &git_path,
            &path,
            reference,
            |exe, root, spec| Ok(blob_text(exe, root, spec)?.map(|doc| doc.content)),
        )
    })
    .await
}

/// 取得指定版本的文件内容。
fn blob(exe: &Path, root: &Path, spec: &str, optional: bool) -> Result<String, String> {
    match blob_text(exe, root, spec)? {
        Some(text) => Ok(text.content),
        None if optional => Ok(String::new()),
        None => Err("changeMissing".into()),
    }
}

/// 读取工作区当前文本。
fn working_text(root: &Path, path: &str) -> Result<String, String> {
    let path = Path::new(path);
    if !path
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err("invalidGitPath".into());
    }
    let target = root.join(path);
    let parent = target
        .parent()
        .and_then(|parent| parent.ancestors().find(|ancestor| ancestor.exists()))
        .ok_or("invalidGitPath")?;
    let canonical = |path: &Path| path.canonicalize().map_err(|error| error.to_string());
    if !canonical(parent)?.starts_with(canonical(root)?) {
        return Err("invalidGitPath".into());
    }
    if let Ok(link) = std::fs::read_link(&target) {
        return Ok(link.to_string_lossy().into_owned());
    }
    text_file::read(&target)
        .map(|text| text.content)
        .map_err(|error| error.kind.into())
}

/// 将阻塞仓库操作移出异步执行线程。
async fn background<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|error| error.to_string())?
}

/// 按相对路径读取工作区文本。拒绝越出根目录的父路径，遇到符号链接时返回链接指向的路径。
/// 文件缺失返回 None，读取或解码失败返回错误。
#[tauri::command]
pub(crate) async fn git_workspace_read_worktree(
    directory: String,
    path: String,
) -> Result<Option<String>, String> {
    background(move || match working_text(Path::new(&directory), &path) {
        Ok(content) => Ok(Some(content)),
        Err(error) if error == "missing" => Ok(None),
        Err(error) => Err(error),
    })
    .await
}

/// 判断给定绝对目录是否位于 Git 工作区。找不到 Git 程序时检查上级目录的 .git 标记，仍可显示配置入口。
#[tauri::command]
pub(crate) async fn git_workspace_available(directory: String, git_path: String) -> bool {
    background(move || {
        let folder = Path::new(&directory);
        if !folder.is_absolute() || !folder.is_dir() {
            return Ok(false);
        }
        if let Ok(exe) = executable(&git_path) {
            return Ok(match repository_root(&exe, &directory) {
                Ok(_) => true,
                Err(error) if error == "noRepository" => false,
                Err(_) => folder
                    .ancestors()
                    .any(|parent| parent.join(".git").exists()),
            });
        }
        // 尚未配置 Git 程序时，工作区仍需显示配置入口。
        Ok(folder
            .ancestors()
            .any(|parent| parent.join(".git").exists()))
    })
    .await
    .unwrap_or(false)
}

/// 读取 Git 版本、仓库根目录、分支引用和各层变更。配置的 Git 路径须为绝对路径。
/// 目录不在仓库内时仍返回 Git 信息，查询命令失败则返回错误。
#[tauri::command]
pub(crate) async fn git_workspace_status(
    directory: String,
    git_path: String,
) -> Result<Workspace, String> {
    background(move || {
        let executable = executable(&git_path)?;
        let version = String::from_utf8_lossy(&stdout(git(&executable, None, ["--version"])?)?)
            .trim()
            .to_owned();
        let root = match repository_root(&executable, &directory) {
            Ok(root) => root,
            Err(error) if error == "noRepository" => {
                return Ok(Workspace {
                    executable,
                    version,
                    repository: None,
                })
            }
            Err(error) => return Err(error),
        };
        let branch = git(
            &executable,
            Some(&root),
            ["symbolic-ref", "--quiet", "--short", "HEAD"],
        )?;
        let branch = branch
            .status
            .success()
            .then(|| String::from_utf8_lossy(&branch.stdout).trim().to_owned());
        let branches = stdout(git(
            &executable,
            Some(&root),
            [
                "for-each-ref",
                "--format=%(refname:lstrip=2)",
                "refs/heads/",
            ],
        )?)?;
        let branches = String::from_utf8_lossy(&branches)
            .lines()
            .map(str::to_owned)
            .collect();
        let refs = stdout(git(
            &executable,
            Some(&root),
            [
                "for-each-ref",
                "--format=%(refname)%09%(symref)",
                "refs/heads/",
                "refs/remotes/",
            ],
        )?)?;
        let refs = String::from_utf8_lossy(&refs)
            .lines()
            .filter_map(|entry| entry.split_once('\t'))
            .filter(|(_, symbolic)| symbolic.is_empty())
            .map(|(reference, _)| reference.to_owned())
            .collect();
        let github = github_remote(&executable, &root);
        let mut changes = changes(&executable, &root)?;
        for change in &mut changes {
            change.mtime = std::fs::metadata(root.join(&change.path))
                .and_then(|metadata| metadata.modified())
                .ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|duration| duration.as_millis() as i64)
                .unwrap_or(0);
        }
        Ok(Workspace {
            executable,
            version,
            repository: Some(Repository {
                root,
                branch,
                branches,
                refs,
                changes,
                github,
            }),
        })
    })
    .await
}

/// 读取指定变更的两侧文本。暂存区与 HEAD 比较，工作区通常与暂存区比较，冲突时以 HEAD 为基准。
/// 新增文件的原文和已删除文件的正文用空串表示，找不到对应路径和层级的变更时返回错误。
#[tauri::command]
pub(crate) async fn git_workspace_diff(
    directory: String,
    git_path: String,
    path: String,
    layer: Layer,
) -> Result<Comparison, String> {
    background(move || {
        let exe = executable(&git_path)?;
        let root = repository_root(&exe, &directory)?;
        let change = changes(&exe, &root)?
            .into_iter()
            .find(|change| change.path == path && change.layer == layer)
            .ok_or("changeMissing")?;
        let old_path = change.old_path.as_deref().unwrap_or(&path);
        let original = match (layer, change.code) {
            (_, '?' | 'A') => String::new(),
            (Layer::Index, _) => blob(&exe, &root, &format!("HEAD:{old_path}"), false)?,
            (Layer::Worktree, 'U') => blob(&exe, &root, &format!("HEAD:{old_path}"), true)?,
            (Layer::Worktree, _) => blob(&exe, &root, &format!(":0:{old_path}"), false)?,
        };
        let modified = match (layer, change.code) {
            (_, 'D') => String::new(),
            (Layer::Index, _) => blob(&exe, &root, &format!(":0:{path}"), false)?,
            (Layer::Worktree, _) => working_text(&root, &path)?,
        };
        Ok(Comparison { original, modified })
    })
    .await
}

/// 按原文件格式编码替换文本。
fn replacement_bytes(
    content: &str,
    text: Option<&text_file::TextDocument>,
) -> Result<Vec<u8>, String> {
    let line_ending = text.map(|text| crate::detect_line_ending(&text.content));
    let content = match line_ending.as_deref() {
        Some("CRLF") => content
            .replace("\r\n", "\n")
            .replace('\r', "\n")
            .replace('\n', "\r\n"),
        Some("CR") => content.replace("\r\n", "\r").replace('\n', "\r"),
        _ => content.replace("\r\n", "\n").replace('\r', "\n"),
    };
    let (bytes, _) = crate::encode_file_content(
        &content,
        text.map_or("UTF-8", |text| text.encoding.as_str()),
    )?;
    if bytes.len() as u64 > text_file::MAX_TEXT_BYTES {
        return Err("comparisonTooLarge".into());
    }
    Ok(bytes)
}

/// 将编辑结果应用到工作区文件。
fn apply_worktree_text(
    exe: &Path,
    root: &Path,
    path: &str,
    expected: &str,
    expected_missing: bool,
    content: &str,
    remove: bool,
) -> Result<String, String> {
    let target = root.join(path);
    let parent = target.parent().ok_or("invalidGitPath")?;
    let existing_parent = parent
        .ancestors()
        .find(|parent| parent.exists())
        .ok_or("invalidGitPath")?;
    let canonical = |path: &Path| path.canonicalize().map_err(|error| error.to_string());
    if !canonical(existing_parent)?.starts_with(canonical(root)?) {
        return Err("invalidGitPath".into());
    }
    let current = match fs::symlink_metadata(&target) {
        Ok(metadata) if metadata.is_file() && !metadata.file_type().is_symlink() => {
            Some(text_file::read(&target).map_err(|error| error.kind.to_owned())?)
        }
        Ok(_) => return Err("unsupportedEdit".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.to_string()),
    };
    if current.is_none() != expected_missing
        || current.as_ref().map_or("", |text| text.content.as_str()) != expected
    {
        return Err("staleComparison".into());
    }
    if remove {
        fs::remove_file(target).map_err(|error| error.to_string())?;
        return Ok(String::new());
    }
    let fallback = if current.is_none() {
        blob_text(exe, root, &format!(":0:{path}"))?
    } else {
        None
    };
    let bytes = replacement_bytes(content, current.as_ref().or(fallback.as_ref()))?;
    let written = text_file::decode(&bytes, false).map_err(|error| error.kind.to_owned())?;
    crate::atomic_write(&target, &bytes)?;
    Ok(written.content)
}

struct IndexLock(Option<PathBuf>);

impl Drop for IndexLock {
    /// 清理本次操作的临时文件。
    fn drop(&mut self) {
        if let Some(path) = &self.0 {
            let _ = fs::remove_file(path);
        }
    }
}

/// 仅更新暂存区中的文本版本。
fn apply_index_text(
    exe: &Path,
    root: &Path,
    path: &str,
    expected: &str,
    expected_missing: bool,
    content: &str,
    remove: bool,
) -> Result<(), String> {
    let index = stdout(git(
        exe,
        Some(root),
        ["rev-parse", "--path-format=absolute", "--git-path", "index"],
    )?)?;
    let index = String::from_utf8(index).map_err(|_| "invalidGitPath")?;
    let index = Path::new(index.trim_end_matches(['\r', '\n']));
    let mut lock_path = index.as_os_str().to_owned();
    lock_path.push(".lock");
    let lock_path = PathBuf::from(lock_path);
    let mut lock_file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&lock_path)
        .map_err(|error| error.to_string())?;
    let mut lock = IndexLock(Some(lock_path.clone()));
    let result = (|| -> Result<(), String> {
        let current = blob_text(exe, root, &format!(":0:{path}"))?;
        if current.is_none() != expected_missing
            || current.as_ref().map_or("", |text| text.content.as_str()) != expected
        {
            return Err("staleComparison".into());
        }
        let staged = stdout(git(
            exe,
            Some(root),
            ["ls-files", "--stage", "-z", "--", path],
        )?)?;
        let tree_entry = if current.is_none() && staged.is_empty() {
            stdout(git(exe, Some(root), ["ls-tree", "-z", "HEAD", "--", path])?)?
        } else {
            staged
        };
        let mode = tree_entry
            .split(|byte| *byte == b' ')
            .next()
            .unwrap_or_default();
        let mode = match mode {
            b"100644" => "100644",
            b"100755" => "100755",
            _ => return Err("unsupportedEdit".into()),
        };
        let fallback = if current.is_none() {
            blob_text(exe, root, &format!("HEAD:{path}"))?
        } else {
            None
        };
        let folder = tempfile::tempdir_in(index.parent().ok_or("invalidGitPath")?)
            .map_err(|error| error.to_string())?;
        let alternate_index = folder.path().join("index");
        fs::copy(index, &alternate_index).map_err(|error| error.to_string())?;
        let mut update = git_command(exe, Some(root));
        update.env("GIT_INDEX_FILE", &alternate_index);
        if remove {
            update.args([
                "--literal-pathspecs",
                "update-index",
                "--force-remove",
                "--",
                path,
            ]);
        } else {
            let bytes = replacement_bytes(content, current.as_ref().or(fallback.as_ref()))?;
            let input = folder.path().join("content");
            fs::write(&input, bytes).map_err(|error| error.to_string())?;
            let object = stdout(git(
                exe,
                Some(root),
                [
                    OsString::from("hash-object"),
                    "-w".into(),
                    "--no-filters".into(),
                    "--".into(),
                    input.into_os_string(),
                ],
            )?)?;
            let object = String::from_utf8(object).map_err(|_| "invalidGitObject")?;
            let entry = format!("{mode},{},{path}", object.trim());
            update.args(["update-index", "--add", "--cacheinfo", &entry]);
        }
        stdout(update.output().map_err(|error| error.to_string())?)?;
        let mut updated = fs::File::open(alternate_index).map_err(|error| error.to_string())?;
        std::io::copy(&mut updated, &mut lock_file).map_err(|error| error.to_string())?;
        lock_file
            .flush()
            .and_then(|_| lock_file.sync_all())
            .map_err(|error| error.to_string())
    })();
    drop(lock_file);
    result?;
    crate::replace_existing_file(&lock_path, index)?;
    lock.0 = None;
    Ok(())
}

/// 应用已保存差异块时的目标状态，区分保留文件内容和移除文件。
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SavedHunkTarget {
    Content,
    Missing,
}

/// 按仓库相对路径将文本写入指定层，或按已保存的操作删除目标。内容或存在状态与预期不符时拒绝覆盖。
/// 工作区通过原子写入更新文件并返回写入后的正文，暂存区在索引锁内更新并返回传入的正文。删除时返回空串。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn git_workspace_apply(
    directory: String,
    git_path: String,
    path: String,
    layer: Layer,
    expected: String,
    expected_missing: bool,
    content: String,
    revision: Option<String>,
    saved_hunk_target: Option<SavedHunkTarget>,
) -> Result<String, String> {
    background(move || {
        if !Path::new(&path)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
        {
            return Err("invalidGitPath".into());
        }
        let exe = executable(&git_path)?;
        let root = repository_root(&exe, &directory)?;
        let revision = revision.filter(|_| layer == Layer::Worktree);
        if let Some(revision) = &revision {
            commit(&exe, &root, revision)?;
        }
        let remove = matches!(saved_hunk_target, Some(SavedHunkTarget::Missing));
        if remove && (expected_missing || !content.is_empty()) {
            return Err("staleComparison".into());
        }
        // 重放已应用的差异块时，文件可能仍受版本控制，但已无待处理的变更。
        let tracked_file = if revision.is_some() || saved_hunk_target.is_some() {
            let files = git(
                &exe,
                Some(&root),
                ["--literal-pathspecs", "ls-files", "-z", "--", &path],
            )?;
            files.status.success()
                && files
                    .stdout
                    .split(|byte| *byte == 0)
                    .any(|file| file == path.as_bytes())
        } else {
            false
        };
        if !tracked_file
            && !changes(&exe, &root)?
                .into_iter()
                .any(|change| change.path == path && change.layer == layer)
        {
            return Err("staleComparison".into());
        }
        match layer {
            Layer::Index => apply_index_text(
                &exe,
                &root,
                &path,
                &expected,
                expected_missing,
                &content,
                remove,
            )
            .map(|_| content),
            Layer::Worktree => apply_worktree_text(
                &exe,
                &root,
                &path,
                &expected,
                expected_missing,
                &content,
                remove,
            ),
        }
    })
    .await
}

/// 切换到本地分支，create 为真时先创建分支。拒绝 HEAD、以短横线开头或不符合 Git 规则的名称。
/// 切换会更新工作区，禁用钩子和远端分支猜测，Git 拒绝切换时返回错误。
#[tauri::command]
pub(crate) async fn git_workspace_switch(
    directory: String,
    git_path: String,
    name: String,
    create: bool,
) -> Result<(), String> {
    background(move || {
        let exe = executable(&git_path)?;
        let root = repository_root(&exe, &directory)?;
        if name.starts_with('-') || name == "HEAD" {
            return Err("invalidBranch".into());
        }
        stdout(git(
            &exe,
            Some(&root),
            ["check-ref-format", &format!("refs/heads/{name}")],
        )?)
        .map_err(|_| "invalidBranch")?;
        let mut args = vec![
            OsString::from("-c"),
            OsString::from("core.hooksPath=/dev/null"),
            OsString::from("switch"),
            OsString::from("--no-guess"),
        ];
        args.push(OsString::from(if create { "-c" } else { "--" }));
        args.push(name.into());
        stdout(git(&exe, Some(&root), args)?).map(|_| ())
    })
    .await
}

/// 提交已暂存的变更。
fn commit(exe: &Path, root: &Path, reference: &str) -> Result<String, String> {
    let object_id = matches!(reference.len(), 40 | 64)
        && reference.bytes().all(|byte| byte.is_ascii_hexdigit());
    if !object_id
        && !reference.starts_with("refs/heads/")
        && !reference.starts_with("refs/remotes/")
    {
        return Err("invalidBranch".into());
    }
    let value = stdout(git(
        exe,
        Some(root),
        [
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{reference}^{{commit}}"),
        ],
    )?)?;
    Ok(String::from_utf8_lossy(&value).trim().to_owned())
}

/// 分支比较的两端、独有提交数、合并基点、提交图和变动列表。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BranchComparison {
    original: String,
    modified: String,
    original_only: usize,
    modified_only: usize,
    merge_bases: Vec<String>,
    graph: String,
    changes: Vec<Change>,
}

/// 比较两个完整的本地或远端分支引用，也可传入完整对象标识。无法解析为提交时返回错误。
/// 返回双方独有的提交数、合并基点、最多 35 条提交的图形日志和包含重命名的文件变更。
#[tauri::command]
pub(crate) async fn git_compare_branches(
    directory: String,
    git_path: String,
    original: String,
    modified: String,
) -> Result<BranchComparison, String> {
    background(move || {
        let exe = executable(&git_path)?;
        let root = repository_root(&exe, &directory)?;
        let original = commit(&exe, &root, &original)?;
        let modified = commit(&exe, &root, &modified)?;
        let range = format!("{original}...{modified}");
        let counts = stdout(git(
            &exe,
            Some(&root),
            ["rev-list", "--left-right", "--count", &range],
        )?)?;
        let counts = String::from_utf8_lossy(&counts);
        let (left, right) = counts.trim().split_once('\t').ok_or("invalidGitStatus")?;
        let base = git(
            &exe,
            Some(&root),
            ["merge-base", "--all", &original, &modified],
        )?;
        let merge_bases = if base.status.code() == Some(1) {
            Vec::new()
        } else {
            String::from_utf8_lossy(&stdout(base)?)
                .lines()
                .map(str::to_owned)
                .collect()
        };
        let graph = stdout(git(
            &exe,
            Some(&root),
            [
                "log",
                "--no-color",
                "--no-show-signature",
                "--no-decorate",
                "--graph",
                "--topo-order",
                "--max-count=35",
                "--format=%h %s",
                &original,
                &modified,
                "--",
            ],
        )?)?;
        let files = stdout(git(
            &exe,
            Some(&root),
            [
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--find-renames",
                "--name-status",
                "-z",
                &original,
                &modified,
                "--",
            ],
        )?)?;
        let mut fields = files
            .split(|byte| *byte == 0)
            .filter(|field| !field.is_empty());
        let mut changes = Vec::new();
        while let Some(status) = fields.next() {
            let code = *status.first().ok_or("invalidGitStatus")? as char;
            let path = String::from_utf8(fields.next().ok_or("invalidGitStatus")?.to_vec())
                .map_err(|_| "invalidGitPath")?;
            let (path, old_path) = if code == 'R' || code == 'C' {
                (
                    String::from_utf8(fields.next().ok_or("invalidGitStatus")?.to_vec())
                        .map_err(|_| "invalidGitPath")?,
                    Some(path),
                )
            } else {
                (path, None)
            };
            changes.push(Change {
                path,
                old_path,
                code,
                layer: Layer::Worktree,
                mtime: 0,
            });
        }
        Ok(BranchComparison {
            original,
            modified,
            original_only: left.parse().map_err(|_| "invalidGitStatus")?,
            modified_only: right.parse().map_err(|_| "invalidGitStatus")?,
            merge_bases,
            graph: String::from_utf8_lossy(&graph).into_owned(),
            changes,
        })
    })
    .await
}

/// 按两侧各自的版本和路径读取文本，支持跨重命名比较。未指定版本或该版本没有目标文件时以空串代替。
/// 引用无效、对象大于 20 MiB 或内容不能解码为文本时返回错误。
#[tauri::command]
pub(crate) async fn git_compare_revisions(
    directory: String,
    git_path: String,
    original: Option<String>,
    modified: Option<String>,
    original_path: String,
    modified_path: String,
) -> Result<Comparison, String> {
    background(move || {
        let exe = executable(&git_path)?;
        let root = repository_root(&exe, &directory)?;
        let read = |reference: Option<String>, path: &str| -> Result<String, String> {
            match reference {
                Some(reference) => {
                    let id = commit(&exe, &root, &reference)?;
                    blob(&exe, &root, &format!("{id}:{path}"), true)
                }
                None => Ok(String::new()),
            }
        };
        Ok(Comparison {
            original: read(original, &original_path)?,
            modified: read(modified, &modified_path)?,
        })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileRevision {
    hash: String,
    parent: Option<String>,
    time: String,
    author: String,
    subject: String,
    path: String,
    previous_path: String,
    #[serde(skip)]
    commit_time: u64,
}

/// 追踪指定文件的历史版本。
fn file_revisions(
    exe: &Path,
    root: &Path,
    path: &str,
    offset: usize,
) -> Result<Vec<FileRevision>, String> {
    let max_count = format!("--max-count={}", offset.saturating_add(51));
    let head = git(exe, Some(root), ["rev-parse", "--verify", "HEAD"])?;
    let mut searched = HashSet::from([path.to_owned()]);
    let mut paths = vec![path.to_owned()];
    let mut seen = HashSet::new();
    let mut revisions = Vec::new();
    while let Some(path) = paths.pop() {
        let mut args = vec![
            "log",
            "--branches",
            "--remotes",
            "--follow",
            "--find-renames",
            "--no-show-signature",
            "--no-color",
            &max_count,
            "--format=%x1e%H%x00%P%x00%ct%x00%aI%x00%an%x00%s",
            "--name-status",
            "-z",
        ];
        if head.status.success() {
            args.push("HEAD");
        }
        args.extend(["--", &path]);
        let output = stdout(git(exe, Some(root), args)?)?;
        for record in output.split(|byte| *byte == 0x1e).skip(1) {
            let mut fields = record
                .split(|byte| *byte == 0)
                .map(|bytes| String::from_utf8_lossy(bytes).into_owned());
            let (
                Some(hash),
                Some(parents),
                Some(commit_time),
                Some(time),
                Some(author),
                Some(subject),
            ) = (
                fields.next(),
                fields.next(),
                fields.next(),
                fields.next(),
                fields.next(),
                fields.next(),
            )
            else {
                continue;
            };
            let status = fields
                .find(|field| !field.trim().is_empty())
                .unwrap_or_default();
            let previous_path = fields
                .next()
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| path.clone());
            let current_path = if status.trim_start().starts_with('R') {
                // 当前分支重命名后，其他分支仍可能沿用旧路径。
                if searched.insert(previous_path.clone()) {
                    paths.push(previous_path.clone());
                }
                fields.next().unwrap_or_else(|| previous_path.clone())
            } else {
                previous_path.clone()
            };
            if seen.insert(hash.clone()) {
                revisions.push(FileRevision {
                    hash,
                    parent: parents.split_whitespace().next().map(str::to_owned),
                    time,
                    author,
                    subject,
                    path: current_path,
                    previous_path,
                    commit_time: commit_time.parse().unwrap_or_default(),
                });
            }
        }
    }
    revisions.sort_by_key(|entry| Reverse(entry.commit_time));
    Ok(revisions.into_iter().skip(offset).take(51).collect())
}

/// 按文件返回的历史记录页，提供仓库根路径、可选远程引用和是否还有后续版本。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileHistory {
    root: PathBuf,
    path: String,
    github_remote: Option<String>,
    github_ref: Option<String>,
    revisions: Vec<FileRevision>,
    has_more: bool,
}

/// 按文件绝对路径跨分支追踪重命名，按提交时间倒序跳过 offset 条记录，返回至多 50 条及是否还有下一页。
/// 相对路径、非仓库目录或首次查询无历史的未跟踪文件返回 None。
#[tauri::command]
pub(crate) async fn git_file_history(
    file: String,
    git_path: String,
    offset: usize,
) -> Result<Option<FileHistory>, String> {
    background(move || {
        let exe = executable(&git_path)?;
        let file = Path::new(&file);
        if !file.is_absolute() {
            return Ok(None);
        }
        let folder = file
            .parent()
            .and_then(Path::to_str)
            .ok_or("invalidGitPath")?;
        let root = match repository_root(&exe, folder) {
            Ok(root) => root,
            Err(error) if error == "noRepository" => return Ok(None),
            Err(error) => return Err(error),
        };
        let relative = file
            .strip_prefix(&root)
            .map(Path::to_path_buf)
            .or_else(|_| {
                file.canonicalize().and_then(|item| {
                    Ok(item
                        .strip_prefix(root.canonicalize()?)
                        .map_err(std::io::Error::other)?
                        .to_owned())
                })
            });
        let path = relative
            .map_err(|_| "invalidGitPath")?
            .to_str()
            .ok_or("invalidGitPath")?
            .replace(std::path::MAIN_SEPARATOR, "/");
        let tracked = git(
            &exe,
            Some(&root),
            ["ls-files", "--error-unmatch", "--", &path],
        )?;
        // 新路径尚无提交时，沿已核对的重命名回看旧路径；未跟踪的同名新文件不继承旧提交。
        let mut revisions = if tracked.status.success() {
            file_revisions(&exe, &root, &path, offset)?
        } else {
            Vec::new()
        };
        if revisions.is_empty() {
            let previous = changes(&exe, &root)?
                .into_iter()
                .find(|change| change.path == path && change.code == 'R')
                .and_then(|change| change.old_path);
            if let Some(previous) = previous {
                revisions = file_revisions(&exe, &root, &previous, offset)?;
            } else if !tracked.status.success() {
                return Ok(None);
            }
        }
        let read_config = |args| {
            git(&exe, Some(&root), args)
                .ok()
                .filter(|output| output.status.success())
                .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_owned())
        };
        let upstream = read_config(vec!["rev-parse", "--abbrev-ref", "@{upstream}"]);
        let remote = upstream
            .as_deref()
            .and_then(|value| value.split_once('/'))
            .map(|(remote, _)| remote)
            .unwrap_or("origin");
        let remote_key = format!("remote.{remote}.url");
        let github_remote = read_config(vec!["config", "--get", &remote_key]);
        let github_ref = upstream
            .as_deref()
            .and_then(|value| value.split_once('/'))
            .map(|(_, branch)| branch.to_owned())
            .or_else(|| read_config(vec!["symbolic-ref", "--short", "HEAD"]));
        let has_more = revisions.len() > 50;
        revisions.truncate(50);
        Ok(Some(FileHistory {
            root,
            path,
            github_remote,
            github_ref,
            revisions,
            has_more,
        }))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 验证重命名来源与独立暂存状态。
    #[test]
    fn status_preserves_rename_sources_and_independent_index_changes() {
        let entries =
            parse_changes(b"RM doc new.md\0doc old.md\0 D removed.md\0?? untracked.md\0").unwrap();
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].path, "doc new.md");
        assert_eq!(entries[0].old_path.as_deref(), Some("doc old.md"));
        assert!(entries[0].layer == Layer::Index);
        assert!(entries[1].layer == Layer::Worktree);
        assert!(entries[1].old_path.is_none());
        assert_eq!(entries[2].code, 'D');
        assert_eq!(entries[3].code, '?');
    }

    /// 验证读取两个二进制版本无需访问工作区。
    #[test]
    fn git_images_preserve_binary_head_and_index_without_reading_worktree() {
        let Ok(exe) = executable("") else { return };
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let run = |args| stdout(git(&exe, Some(root), args).unwrap()).unwrap();
        run(vec!["init", "-q"]);
        let path = "a b.png";
        let read = |reference: Option<&str>| {
            tauri::async_runtime::block_on(git_image_blob(
                root.to_string_lossy().into_owned(),
                exe.to_string_lossy().into_owned(),
                path.into(),
                reference.map(str::to_owned),
            ))
            .unwrap()
            .map(|value| general_purpose::STANDARD.decode(value).unwrap())
        };
        assert_eq!(read(None), None);
        fs::write(root.join(path), [0, 255, 1]).unwrap();
        run(vec!["add", "--", path]);
        run(vec![
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-qm",
            "fixture",
        ]);
        let hash = String::from_utf8(run(vec!["rev-parse", "HEAD"])).unwrap();
        fs::write(root.join(path), [0, 254, 2]).unwrap();
        run(vec!["add", "--", path]);
        fs::remove_file(root.join(path)).unwrap();
        assert_eq!(read(None), Some(vec![0, 254, 2]));
        assert_eq!(read(Some("HEAD")), Some(vec![0, 255, 1]));
        assert_eq!(read(Some(hash.trim())), read(Some("HEAD")));
    }

    /// 验证三层文本可独立比较。
    #[test]
    fn git_compares_head_index_and_working_tree_independently() {
        let Ok(exe) = executable("") else { return };
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let run = |args| stdout(git(&exe, Some(root), args).unwrap()).unwrap();
        run(vec!["init", "-q"]);
        let file = root.join("a note.md");
        std::fs::write(&file, "original\n").unwrap();
        run(vec!["add", "--", "a note.md"]);
        run(vec![
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-qm",
            "Fixture",
        ]);
        let head = String::from_utf8(run(vec!["rev-parse", "HEAD"])).unwrap();
        let apply_history = |expected: &str, content: &str| {
            tauri::async_runtime::block_on(git_workspace_apply(
                root.to_string_lossy().into_owned(),
                exe.to_string_lossy().into_owned(),
                "a note.md".into(),
                Layer::Worktree,
                expected.into(),
                false,
                content.into(),
                Some(head.trim().into()),
                None,
            ))
        };
        apply_history("original\n", "from history\n").unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "from history\n");
        assert_eq!(
            apply_history("original\n", "stale").unwrap_err(),
            "staleComparison"
        );
        std::fs::write(&file, "staged\n").unwrap();
        run(vec!["add", "--", "a note.md"]);
        std::fs::write(&file, "working\n").unwrap();
        let compare = |layer| {
            tauri::async_runtime::block_on(git_workspace_diff(
                root.to_string_lossy().into_owned(),
                exe.to_string_lossy().into_owned(),
                "a note.md".into(),
                layer,
            ))
            .unwrap()
        };
        let reference = |name| {
            tauri::async_runtime::block_on(git_reference_text(
                root.to_string_lossy().into_owned(),
                exe.to_string_lossy().into_owned(),
                "a note.md".into(),
                name,
            ))
            .unwrap()
            .unwrap()
        };
        assert_eq!(reference(None).trim_end(), "staged");
        assert_eq!(reference(Some("HEAD".into())).trim_end(), "original");
        let staged = compare(Layer::Index);
        assert_eq!(staged.original.trim_end(), "original");
        assert_eq!(staged.modified.trim_end(), "staged");
        let working = compare(Layer::Worktree);
        assert_eq!(working.original.trim_end(), "staged");
        assert_eq!(working.modified.trim_end(), "working");

        let apply = |layer, expected: String, content: &str| {
            tauri::async_runtime::block_on(git_workspace_apply(
                root.to_string_lossy().into_owned(),
                exe.to_string_lossy().into_owned(),
                "a note.md".into(),
                layer,
                expected,
                false,
                content.into(),
                None,
                None,
            ))
        };
        apply(Layer::Index, staged.modified, "index edit\n").unwrap();
        assert_eq!(compare(Layer::Index).modified.trim_end(), "index edit");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "working\n");
        assert_eq!(
            apply(Layer::Index, "staged\n".into(), "unsafe overwrite").unwrap_err(),
            "staleComparison"
        );
        apply(Layer::Worktree, working.modified, "working edit\n").unwrap();
        assert_eq!(compare(Layer::Index).modified.trim_end(), "index edit");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "working edit\n");

        let switch = |name: &str, create| {
            tauri::async_runtime::block_on(git_workspace_switch(
                root.to_string_lossy().into_owned(),
                exe.to_string_lossy().into_owned(),
                name.into(),
                create,
            ))
            .unwrap()
        };
        let initial_branch =
            String::from_utf8(run(vec!["symbolic-ref", "--short", "HEAD"])).unwrap();
        switch("review/notes", true);
        assert_eq!(
            run(vec!["symbolic-ref", "--short", "HEAD"]),
            b"review/notes\n"
        );
        switch(initial_branch.trim(), false);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "working edit\n");

        apply(Layer::Worktree, "working edit\n".into(), "index edit\n").unwrap();
        apply(Layer::Index, "index edit\n".into(), "original\n").unwrap();
        apply(Layer::Worktree, "index edit\n".into(), "original\n").unwrap();
        let replay = |layer, expected: &str, expected_missing, content: &str, target| {
            tauri::async_runtime::block_on(git_workspace_apply(
                root.to_string_lossy().into_owned(),
                exe.to_string_lossy().into_owned(),
                "a note.md".into(),
                layer,
                expected.into(),
                expected_missing,
                content.into(),
                None,
                Some(target),
            ))
        };
        assert_eq!(
            replay(
                Layer::Worktree,
                "stale",
                false,
                "",
                SavedHunkTarget::Missing
            )
            .unwrap_err(),
            "staleComparison"
        );
        replay(
            Layer::Worktree,
            "original\n",
            false,
            "",
            SavedHunkTarget::Missing,
        )
        .unwrap();
        assert!(!file.exists());
        replay(
            Layer::Worktree,
            "",
            true,
            "original\n",
            SavedHunkTarget::Content,
        )
        .unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "original\n");
        replay(
            Layer::Index,
            "original\n",
            false,
            "",
            SavedHunkTarget::Missing,
        )
        .unwrap();
        assert!(blob_text(&exe, root, ":0:a note.md").unwrap().is_none());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "original\n");
        replay(
            Layer::Index,
            "",
            true,
            "original\n",
            SavedHunkTarget::Content,
        )
        .unwrap();
        assert!(run(vec!["status", "--porcelain"]).is_empty());
    }

    /// 验证分叉分支和重命名前的历史读取。
    #[test]
    fn compares_diverged_branches_and_reads_history_across_a_rename() {
        let Ok(exe) = executable("") else { return };
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let run = |args| stdout(git(&exe, Some(root), args).unwrap()).unwrap();
        run(vec!["init", "-q", "-b", "base"]);
        run(vec!["config", "user.name", "Test"]);
        run(vec!["config", "user.email", "test@example.invalid"]);
        run(vec!["config", "commit.gpgsign", "false"]);
        let text = "first line\nsecond line\nthird line\nfourth line\n";
        std::fs::write(root.join("old note.md"), text).unwrap();
        run(vec!["add", "--", "old note.md"]);
        run(vec!["commit", "-qm", "Initial note"]);
        run(vec!["switch", "-qc", "topic"]);
        run(vec!["mv", "old note.md", "new note.md"]);
        run(vec!["commit", "-qm", "Move note"]);
        run(vec!["switch", "-q", "base"]);
        std::fs::write(root.join("old note.md"), format!("{text}base addition\n")).unwrap();
        run(vec!["commit", "-qam", "Base edit"]);
        run(vec!["switch", "-q", "topic"]);
        std::fs::write(root.join("new note.md"), format!("{text}backup only\n")).unwrap();
        run(vec!["stash", "push", "-qm", "Backup change"]);

        let root_path = root.to_string_lossy().into_owned();
        let executable_path = exe.to_string_lossy().into_owned();
        let relation = tauri::async_runtime::block_on(git_compare_branches(
            root_path.clone(),
            executable_path.clone(),
            "refs/heads/base".into(),
            "refs/heads/topic".into(),
        ))
        .unwrap();
        assert_eq!((relation.original_only, relation.modified_only), (1, 1));
        assert_eq!(relation.merge_bases.len(), 1);
        assert!(relation.graph.contains("Move note"));
        assert_eq!(relation.changes.len(), 1);
        assert_eq!(relation.changes[0].old_path.as_deref(), Some("old note.md"));
        assert_eq!(relation.changes[0].path, "new note.md");
        let history = tauri::async_runtime::block_on(git_file_history(
            root.join("new note.md").to_string_lossy().into_owned(),
            executable_path.clone(),
            0,
        ))
        .unwrap()
        .unwrap();
        let rename = history
            .revisions
            .iter()
            .find(|entry| entry.subject == "Move note")
            .unwrap();
        assert_eq!(
            (rename.previous_path.as_str(), rename.path.as_str()),
            ("old note.md", "new note.md")
        );
        assert!(history
            .revisions
            .iter()
            .any(|entry| entry.subject == "Initial note"));
        assert!(history
            .revisions
            .iter()
            .any(|entry| entry.subject == "Base edit"));
        assert!(!history
            .revisions
            .iter()
            .any(|entry| entry.subject.contains("Backup change")));
        let compare = tauri::async_runtime::block_on(git_compare_revisions(
            root_path,
            executable_path,
            Some(relation.original),
            Some(relation.modified),
            "old note.md".into(),
            "new note.md".into(),
        ))
        .unwrap();
        assert!(compare.original.contains("base addition"));
        assert_eq!(compare.modified.replace("\r\n", "\n"), text);
    }
}
