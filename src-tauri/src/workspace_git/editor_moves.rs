//! Git 尚未暂存改名时通常只返回删除和未跟踪两行。仅用本次会话内成功的文件操作补全这层关系。

use super::{Change, Layer};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
};

struct Move {
    from: PathBuf,
    to: PathBuf,
    created: Option<SystemTime>,
}

static MOVES: Mutex<VecDeque<Move>> = Mutex::new(VecDeque::new());

/// 在文件操作成功后登记新旧路径。复制、目标复用或移回原址会解除旧关联。
pub(crate) fn record(source: Option<&str>, destination: &str) {
    let Ok(mut moves) = MOVES.lock() else { return };
    let to = PathBuf::from(destination);
    let source = source.map(Path::new);
    moves.retain(|item| item.to != to && item.from != to && Some(item.from.as_path()) != source);
    let Some(source) = source else { return };
    let Ok(metadata) = fs::symlink_metadata(&to) else {
        return;
    };
    if !metadata.is_file() {
        return;
    }
    let created = metadata.created().ok();
    let mut from = source.to_owned();
    if let Some(index) = moves.iter().position(|item| item.to == source) {
        if let Some(previous) = moves.remove(index) {
            if previous.created == created && !previous.from.exists() {
                from = previous.from;
            }
        }
    }
    if from != to {
        if moves.len() == 256 {
            moves.pop_front();
        }
        moves.push_back(Move { from, to, created });
    }
}

/// 只合并同仓库工作区中能被操作记录一一核对的删除和未跟踪项，保留暂存区单独的修改。
pub(super) fn reconcile(root: &Path, changes: &mut Vec<Change>) {
    let Ok(mut moves) = MOVES.lock() else { return };
    if !moves.iter().any(|item| item.to.starts_with(root)) {
        return;
    }
    let mut removed = HashMap::new();
    let mut added = HashMap::new();
    for (index, change) in changes.iter().enumerate() {
        if change.layer == Layer::Worktree {
            match change.code {
                'D' => removed.insert(root.join(&change.path), index),
                '?' => added.insert(root.join(&change.path), index),
                _ => None,
            };
        }
    }
    let mut paired = HashSet::new();
    moves.retain(|item| {
        if !item.to.starts_with(root) || !item.from.starts_with(root) {
            return true;
        }
        let (Some(&left), Some(&right)) = (removed.get(&item.from), added.get(&item.to)) else {
            return false;
        };
        if !matches!(fs::symlink_metadata(&item.from), Err(error) if error.kind() == std::io::ErrorKind::NotFound)
            || !fs::symlink_metadata(&item.to)
                .is_ok_and(|meta| meta.is_file() && meta.created().ok() == item.created)
        {
            return false;
        }
        changes[right].old_path = Some(changes[left].path.clone());
        changes[right].code = 'R';
        paired.insert(left);
        true
    });
    if !paired.is_empty() {
        let mut index = 0;
        changes.retain(|_| {
            index += 1;
            !paired.contains(&(index - 1))
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace_git::{
        changes, executable, git, git_file_history, git_workspace_diff, repository_root, stdout,
    };

    /// 在真实 Git 仓库中核对未暂存的连续改名、两侧读取、历史追溯、同名复用和不改动暂存区。
    #[test]
    fn history_pairs_only_confirmed_unstaged_moves() {
        let Ok(exe) = executable("") else { return };
        let dir = tempfile::tempdir().unwrap();
        let run = |args| stdout(git(&exe, Some(dir.path()), args).unwrap()).unwrap();
        run(vec!["init", "-q"]);
        run(vec!["config", "user.name", "Test"]);
        run(vec!["config", "user.email", "test@example.invalid"]);
        run(vec!["config", "commit.gpgsign", "false"]);
        let root = repository_root(&exe, &dir.path().to_string_lossy()).unwrap();
        let old = root.join("page.html");
        let mid = root.join("page.txt");
        let new = root.join("script.ts");
        fs::write(&old, "version 1").unwrap();
        run(vec!["add", "page.html"]);
        run(vec!["commit", "-qm", "Initial"]);
        let index = run(vec!["ls-files", "--stage"]);
        fs::rename(&old, &mid).unwrap();
        // 两个文件逐字相同，没有编辑器记录也不能把删除和新增当作一次移动。
        assert_eq!(changes(&exe, &root).unwrap().len(), 2);
        record(old.to_str(), mid.to_str().unwrap());
        fs::rename(&mid, &new).unwrap();
        record(mid.to_str(), new.to_str().unwrap());
        fs::write(&new, "version 2").unwrap();
        let list = changes(&exe, &root).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].code, 'R');
        assert_eq!(list[0].path, "script.ts");
        assert_eq!(list[0].old_path.as_deref(), Some("page.html"));
        let diff = tauri::async_runtime::block_on(git_workspace_diff(
            root.to_string_lossy().into_owned(),
            exe.to_string_lossy().into_owned(),
            "script.ts".into(),
            Layer::Worktree,
        ))
        .unwrap();
        assert_eq!(diff.original, "version 1");
        assert_eq!(diff.modified, "version 2");
        let history = tauri::async_runtime::block_on(git_file_history(
            new.to_string_lossy().into_owned(),
            exe.to_string_lossy().into_owned(),
            0,
        ))
        .unwrap()
        .unwrap();
        assert_eq!(history.path, "script.ts");
        assert_eq!(history.revisions[0].path, "page.html");
        assert_eq!(run(vec!["ls-files", "--stage"]), index);
        fs::write(&old, "unrelated").unwrap();
        let list = changes(&exe, &root).unwrap();
        assert_eq!(list.len(), 2);
        assert!(list.iter().all(|entry| entry.old_path.is_none()));
    }
}
