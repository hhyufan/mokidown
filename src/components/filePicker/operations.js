import { invoke } from '@tauri-apps/api/core';
import { withFileMove } from '@/services/localFileGuard';
import { applyWorkspaceMove, hasOpenDestination } from '@/services/workspaceMoves';
import { hideMovedExplorerEntry, loadWorkspaceFiles, runWorkspaceCreate } from '@/services/workspaceFiles';
import { deleteFile, renameFile, showInExplorer, writeFileContent } from '@utils/tauriApi';
import { explorerPathKey, parentDirectory } from '@utils/explorerPaths';
import useFileStore from '@store/useFileStore';
import { resolvePath, validName } from './paths';

/** 移动后同步已打开的标签、文件监听、最近记录和历史。 */
function moved(source, destination) {
  hideMovedExplorerEntry(source);
  applyWorkspaceMove(source, destination);
}

/** 复用侧栏的传输队列和防覆盖策略，复制时遇到重名自动分配新名称。 */
async function paste(directory) {
  const { paths, cut } = await invoke('read_clipboard_for_paste', { includeImage: false });
  if (!paths?.length) throw new Error('noFiles');
  let copiedOnly = false;
  for (const source of paths) {
    const name = source.split(/[\\/]/).at(-1);
    if (!validName(name) || !parentDirectory(source)) throw new Error('invalid');
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const suffix = name.slice(base.length);
    for (let index = 1; ; index++) {
      const candidate = index === 1 ? name : base + ' (' + index + ')' + suffix;
      const target = resolvePath(directory, candidate);
      if (cut && explorerPathKey(target) === explorerPathKey(source)) break;
      const result = await withFileMove([source, target], async () => {
        if (hasOpenDestination(target, null, true)) return { status: 'conflict' };
        const transfer = await invoke('transfer_dropped_entry', {
          source, directory, name: candidate, effect: cut ? 'move' : 'copy',
        });
        if (transfer.moved) moved(source, transfer.path);
        return transfer;
      });
      if (result.status !== 'conflict') {
        if (cut && result.status === 'finished' && !result.moved) copiedOnly = true;
        break;
      }
      if (cut || index >= 100) throw new Error('exists');
    }
  }
  if (copiedOnly) throw new Error('copiedOnly');
}

/** 只操作右键时的固定选择。创建使用独占写入，移除走系统回收站。 */
export async function runPickerAction({ type, files, name }, directory) {
  const first = files[0];
  if (type === 'copy') return navigator.clipboard.writeText(files.map((file) => file.path).join('\r\n') || directory);
  if (type === 'reveal') return showInExplorer(first?.path || directory);
  if (type === 'cut' || type === 'copyFiles') {
    return invoke('write_clipboard_paths', { paths: files.map((file) => file.path), cut: type === 'cut' });
  }
  if (type === 'paste') return paste(directory);
  if (type === 'remove') {
    for (const file of files) {
      const result = await deleteFile(file.path);
      if (!result.success) throw new Error('inaccessible');
      hideMovedExplorerEntry(file.path);
    }
    return;
  }
  if (!validName(name)) throw new Error('invalid');
  const target = resolvePath(directory, name);
  if (type === 'newFolder') return invoke('picker_create_folder', { directory, name });
  if (hasOpenDestination(target, first?.path, true)) throw new Error('exists');
  if (type === 'newFile') {
    await runWorkspaceCreate(target, () => writeFileContent(target, '', { createOnly: true }));
  } else if (type === 'rename' && first.name !== name) {
    await withFileMove([first.path, target], async () => {
      const result = await renameFile(first.path, target);
      if (!result.success) throw new Error(result.message?.includes('already exists') ? 'exists' : 'inaccessible');
      moved(first.path, target);
    });
  }
}

/** 文件操作完成后只更新原有工作区，不把选择器当前路径设成工作区。 */
export async function refreshWorkspace() {
  const path = useFileStore.getState().currentDir;
  if (path) await loadWorkspaceFiles(path, {
    /** 防止异步刷新覆盖用户新打开的工作区。 */
    isCurrent: () => useFileStore.getState().currentDir === path,
  });
}
