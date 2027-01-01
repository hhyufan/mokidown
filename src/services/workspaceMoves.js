/**
 * 文件树、标签页改名与拖放共用路径迁移流程。只在原生操作成功后调用，
 * 并在释放目录读写队列之前完成标签、磁盘基线、监听器和导航记录的切换。
 */
import useEditorStore from '@store/useEditorStore';
import useFileStore from '@store/useFileStore';
import useHistoryStore from '@store/useHistoryStore';
import { explorerPathKey, getFileName } from '@utils/pathUtils';
import { isAndroidRuntime } from '@utils/platform';
import { startFileWatching, stopFileWatching } from '@utils/tauriApi';
import { moveDiskBaseline } from './localFileGuard';

const moveListeners = new Set();
const workspaceListeners = new Set();

/** 供项目树在目录快照替换前迁移选择与展开路径。 */
export function onWorkspaceMove(listener) {
  workspaceListeners.add(listener);
  return () => workspaceListeners.delete(listener);
}

/** 同时迁移目录本身和子项路径，不把同前缀的相邻目录算入其中。 */
function moveExplorerPaths(from, destination, name) {
  const root = explorerPathKey(from);
  const target = explorerPathKey(destination);
  /** 只替换匹配的路径段，子目录保留原始大小写。 */
  function path(value) {
    if (!value) return value;
    const key = explorerPathKey(value);
    if (key === root) return destination;
    return key.startsWith(root + '/') ? destination + value.slice(from.length) : value;
  }
  /** 目录名和展开链使用同一次改名后的真实路径。 */
  function entry(file) {
    const next = path(file.path);
    return next === file.path
      ? file
      : {
          ...file,
          path: next,
          name: next === destination ? name : file.name,
          ancestors: file.ancestors?.map(path),
        };
  }
  useFileStore.setState((state) => {
    const currentDir = path(state.currentDir);
    const folder = state.projectCreationFolder;
    const projectCreationFolder = folder && entry(folder);
    const dirHistory = state.dirHistory.map(path);
    const keys = Object.keys(state.folderFileDefaults).filter(
      (key) => key === root || key.startsWith(root + '/'),
    );
    if (
      currentDir === state.currentDir &&
      folder === projectCreationFolder &&
      !keys.length &&
      dirHistory.every((value, index) => value === state.dirHistory[index])
    )
      return state;
    const folderFileDefaults = { ...state.folderFileDefaults };
    for (const key of keys) {
      delete folderFileDefaults[key];
      folderFileDefaults[target + key.slice(root.length)] = state.folderFileDefaults[key];
    }
    return { currentDir, dirHistory, projectCreationFolder, folderFileDefaults };
  });
  for (const listener of workspaceListeners) listener({ path, entry });
  return path;
}

/**
 * 磁盘文件被外部删除后，原路径仍可能绑定着用户尚未保存的标签。
 * 目录改名还需检查全部后代，避免将旧缓冲区覆盖到另一个打开的标签上。
 */
export function hasOpenDestination(destination, sourceId, includeChildren = false) {
  const target = explorerPathKey(destination);
  if (!target) return false;
  return useEditorStore.getState().tabs.some(({ path, id }) => {
    if (!path || id === sourceId) return false;
    const key = explorerPathKey(path);
    return key === target || (includeChildren && key.startsWith(target + '/'));
  });
}

/** 编辑区持有自动保存队列。文件树或右键菜单卸载时，待保存任务仍由编辑区接管。 */
export function onTabMoved(listener) {
  moveListeners.add(listener);
  return () => {
    moveListeners.delete(listener);
  };
}

/**
 * 使用操作完成时的标签和最新缓冲区。子孙路径保留原有大小写，
 * 只在路径分隔符处匹配目录，避免连带移动同前缀的其他目录。
 * @param {string} source 原始路径。
 * @param {string} destination 原生接口返回的实际路径或文档 URI。
 * @param {string} name 新的显示文件名，SAF 使用提供方的名称而非 URI 末段。
 */
export function applyWorkspaceMove(source, destination, name = getFileName(destination)) {
  const from = source.replace(/[\\/]+$/, '');
  const root = explorerPathKey(from);
  const movePath = moveExplorerPaths(from, destination, name);
  const files = useFileStore.getState();
  const editor = useEditorStore.getState();
  const tabs = new Map(editor.tabs.filter((tab) => tab.path).map((tab) => [tab.path, tab]));
  const paths = new Set([
    ...tabs.keys(),
    ...files.recentFiles.map((file) => file.path),
    ...files.bookmarkedPaths.map((entry) => (typeof entry === 'string' ? entry : entry.path)),
  ]);
  for (const path of paths) {
    if (!path) continue;
    const key = explorerPathKey(path);
    const exact = key === root;
    if (!exact && !key.startsWith(root + '/')) continue;
    const target = movePath(path);
    const fileName = exact ? name : getFileName(target);
    const tab = tabs.get(path);
    if (tab) {
      moveDiskBaseline(path, target);
      editor.updateTabPath(tab.id, target, fileName, { preserveConflict: true });
      useHistoryStore.getState().moveLocalComparison(tab.id, target);
      if (!isAndroidRuntime() && !tab.image && path !== target) {
        void stopFileWatching(path).catch(() => {});
        void startFileWatching(target).catch(() => {});
      }
      for (const listener of moveListeners) listener(target);
    }
    files.replaceRecentFilePath(path, target, fileName);
    files.replaceBookmarkPath(path, target);
  }
}
