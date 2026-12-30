import { closeDirectoryIndex, getDirectoryContents, openDirectoryIndex, readDirectoryPage, locateDirectoryEntry } from '@utils/tauriApi';
import { sortDirectoryContents } from '@utils/directoryContents';
import { usesDirectoryIndex } from './workspaceFiles';
import { presentPluginFiles } from './pluginFilePresentation';

let generation = 0;
let session = 0;

/**
 * 为不走索引的项目列表探测直接子目录的可读性，最多同时枚举 4 个目录。
 * @param {object[]} items 目录条目，保留文件模式使用的原始对象。
 * @param {Function} [isCurrent] 请求过期后停止分派任务，正在读取的结果也不再写入。
 * @returns {Promise<object[]>} 按原顺序返回副本，已探测的目录标记为可读、空或不可读。
 */
export async function inspectProjectChildren(items, isCurrent = () => true) {
  const result = [...items];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (isCurrent() && cursor < items.length) {
      const index = cursor++, file = items[index];
      if (!file.is_dir) continue;
      try {
        const children = await getDirectoryContents(file.path);
        if (isCurrent()) result[index] = { ...file, directoryState: children.length ? 'readable' : 'empty' };
      } catch (error) {
        if (isCurrent()) result[index] = { ...file, directoryState: 'unreadable', directoryError: String(error) };
      }
    }
  }));
  return result;
}

/**
 * 按项目视图的排序和插件配置创建子目录数据源工厂。
 * 原生索引支持分页和路径定位。无索引或启用展示插件时先完整枚举，再过滤、排序并探测子目录。
 * @returns {Function} 接收路径并立即返回数据源。调用方等待 ready 读取初始数据，用完调用 close 释放或取消。
 */
export function projectDirectoryProvider({ sortBy, sortOrder, providers = [] }) {
  const prefix = `project-${Date.now()}-${++session}`;
  return (path) => {
    if (!usesDirectoryIndex(path) || providers.length) {
      let active = true;
      return {
        owned: true,
        /** 停用目录加载结果。 */
        close: () => {
          active = false;
        },
        ready: getDirectoryContents(path).then(async (entries) => {
          const visible = await presentPluginFiles(entries, providers, () => active);
          const items = await inspectProjectChildren(
            sortDirectoryContents(visible, { sortBy, sortOrder }),
            () => active,
          );
          return { items, total: items.length };
        }),
      };
    }
    generation = Math.max(generation + 1, Date.now() * 1000);
    const id = `directory-${generation}`;
    const scope = `${prefix}:${path}`;
    return {
      id, scope, owned: true, pageSize: 256,
      ready: openDirectoryIndex(id, path, sortBy, sortOrder, scope),
      /** 按索引分页读取目录。 */
      read: (page) => readDirectoryPage(id, page * 256, 256, scope),
      /** 查询条目在索引中的位置。 */
      locate: (path) => locateDirectoryEntry(id, path, scope),
      /** 释放原生目录索引。 */
      close: () => closeDirectoryIndex(id, scope),
    };
  };
}

/**
 * 将文件视图已有的根目录索引快照包装为项目树数据源。索引所有权保留在原视图，项目树不负责关闭。
 * @returns {object|null} 支持分页和定位的共享数据源，没有快照时返回 null。
 */
export function projectRootSource(snapshot) {
  if (!snapshot) return null;
  return { ...snapshot, owned: false,
    /** 按快照页大小读取目录页。 */
    read: (page) => readDirectoryPage(snapshot.id, page * snapshot.pageSize, snapshot.pageSize),
    /** 在复用的目录索引中定位条目。 */
    locate: (path) => locateDirectoryEntry(snapshot.id, path),
  };
}
