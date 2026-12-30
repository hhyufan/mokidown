import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { filePath } from '@utils/gitHistory';
import { explorerPathKey } from '@utils/pathUtils';
import { isAndroidRuntime } from '@utils/platform';

// 文件树只关心增删，正文监听只接收文本。资源监听独立按目录共享，避免为每个引用创建 watcher。
const directories = new Map();
let subscriptions;

/** 按路径通知资源订阅者。 */
function dispatch({ directory, names }) {
  const group = directories.get(explorerPathKey(directory));
  if (!group) return;
  const changed = names.length ? new Set(names.map(group.keyOf)) : null;
  for (const [key, entry] of group.files) {
    if (!changed || changed.has(key)) schedule(entry);
  }
}

/** 合并同一资源的连续变化。 */
function schedule(entry, reason = 'change') {
  if (entry.timer && reason === 'focus') return;
  clearTimeout(entry.timer);
  entry.deadline ??= Date.now() + 400;
  entry.timer = setTimeout(
    () => {
      entry.timer = null;
      entry.deadline = null;
      for (const callback of entry.listeners) callback(reason);
    },
    Math.min(90, entry.deadline - Date.now()),
  );
}

/** 恢复焦点后重新核对订阅资源。 */
function refresh() {
  if (document.hidden) return;
  for (const group of directories.values()) {
    for (const entry of group.files.values()) schedule(entry, 'focus');
  }
}

/** 连接原生目录变更事件。 */
function connect() {
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  return Promise.all(
    [
      listen('resource-changed', ({ payload }) => dispatch(payload), {
        target: window.__TAURI_INTERNALS__.metadata?.currentWindow?.label,
      }),
      listen('file-changed', ({ payload }) => {
        const path = payload?.path;
        if (!path) return;
        const dir = path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
        dispatch({ directory: dir, names: [path.slice(dir.length)] });
      }),
    ].map((pending) => pending.catch(() => null)),
  );
}

/** 按订阅数量启停目录监视。 */
function setWatching(directory, enabled) {
  return invoke('watch_resource_directory', { directory, enabled }).catch(() => false);
}

/** 合并原子替换的成串通知。目录内最后一个使用者离开才注销，避免干扰其它编辑器。 */
export function watchResource(path, receive) {
  if (
    !path ||
    typeof window === 'undefined' ||
    !window.__TAURI_INTERNALS__ ||
    isAndroidRuntime() ||
    !/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(path)
  )
    return () => {};
  const directory = path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const dirKey = explorerPathKey(directory);
  const key = explorerPathKey(path);
  let group = directories.get(dirKey);
  if (!group) {
    group = {
      directory,
      files: new Map(),
      /** 生成共享资源监听键。 */
      keyOf: (name) => explorerPathKey(directory + name),
    };
    directories.set(dirKey, group);
    subscriptions ??= connect();
    subscriptions.then(() => {
      if (directories.get(dirKey) === group) void setWatching(directory, true);
    });
  }
  const entry = group.files.get(key) ?? { listeners: new Set() };
  group.files.set(key, entry);
  entry.listeners.add(receive);
  return () => {
    if (!entry.listeners.delete(receive) || entry.listeners.size) return;
    clearTimeout(entry.timer);
    group.files.delete(key);
    if (group.files.size) return;
    directories.delete(dirKey);
    void setWatching(group.directory, false);
    if (!directories.size) {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      subscriptions.then((stops) => stops.forEach((stop) => stop?.())).catch(() => {});
      subscriptions = null;
    }
  };
}

/** HEAD 会随切分支或新提交改变，提交哈希则固定不变。多个通知只读一次。 */
export function watchGitReference(repository, reference, receive) {
  if (reference && reference !== 'HEAD') return () => {};
  const paths = reference ? ['.git/HEAD', '.git/logs/HEAD'] : ['.git/index'];
  let timer;
  const stops = paths.map((path) =>
    watchResource(filePath(repository, path), () => {
      clearTimeout(timer);
      timer = setTimeout(receive, 16);
    }),
  );
  return () => {
    clearTimeout(timer);
    stops.forEach((stop) => stop());
  };
}
