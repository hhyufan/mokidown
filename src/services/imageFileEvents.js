import { explorerPathKey } from '@utils/pathUtils';
import { rasterImageType, writableImageType } from '@utils/imageFileTypes';
import { readImageFile } from '@utils/tauriApi';
import { invoke } from '@tauri-apps/api/core';
import { watchResource } from './resourceWatch';

export async function identical(a, b) {
  if (a.size !== b.size) return false;
  const stride = 256 * 1024;
  for (let offset = 0; offset < a.size; offset += stride) {
    const [left, right] = await Promise.all(
      [a, b].map(
        async (file) => new Uint8Array(await file.slice(offset, offset + stride).arrayBuffer()),
      ),
    );
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  }
  return true;
}

// 一张图对应一个磁盘读取队列。图源变更与应用内保存共用通知，旧读取不能覆盖后来写入的版本。
const files = new Map();

export function rememberImageBaseline(path, blob) {
  const group = files.get(explorerPathKey(path));
  if (group && !group.last && !group.request) group.last = blob;
}

async function reload(group, reason) {
  const { path } = group;
  const request = ++group.request;
  clearTimeout(group.retry);
  const current = () => request === group.request && group.listeners.size > 0;
  try {
    if (reason === 'focus') {
      const info = await invoke('get_file_info', { path });
      if (!current()) return;
      const stamp = info?.modified_ms && info.modified_ms + ':' + info.size;
      if (stamp && group.stamp === stamp) return;
      group.stamp = stamp;
    } else group.stamp = null;
    const blob = await readImageFile(path, rasterImageType(path));
    if (!current() || (group.last && (await identical(group.last, blob)))) return;
    const header = blob.type === 'image/png' ? blob : blob.slice(0, 21);
    const type = writableImageType(blob.type, new Uint8Array(await header.arrayBuffer()));
    if (current()) notifyImageWritten(path, blob, type);
  } catch {
    if (!current()) return;
    // 编辑器和 Git 都可能先移除再替换，给临时缺失的文件留出恢复时间。
    if (reason !== 'retry') group.retry = setTimeout(() => reload(group, 'retry'), 300);
    else notifyImageWritten(path, null, null);
  }
}

export function watchImageFile(path, receive) {
  const key = explorerPathKey(path);
  let group = files.get(key);
  if (!group) {
    group = { path, listeners: new Set(), request: 0, last: null };
    files.set(key, group);
    group.stop = watchResource(path, (reason) => reload(group, reason));
  }
  group.listeners.add(receive);
  return () => {
    if (!group.listeners.delete(receive) || group.listeners.size) return;
    clearTimeout(group.retry);
    group.stop();
    files.delete(key);
  };
}

export function notifyImageWritten(path, blob, type = blob?.type) {
  const group = files.get(explorerPathKey(path));
  if (!group) return;
  group.request++;
  group.last = blob;
  group.stamp = null;
  clearTimeout(group.retry);
  for (const receive of group.listeners) {
    try {
      receive(blob, type);
    } catch (error) {
      console.warn('Image refresh failed', error);
    }
  }
}
