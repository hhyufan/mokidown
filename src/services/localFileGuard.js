import { explorerPathKey } from '@utils/pathUtils';

/**
 * 本地工作副本的版本和操作队列。文件监听只提示需要复查，判断冲突要比较
 * 最近一次已知的磁盘正文、当前编辑缓冲区、当前磁盘正文三个版本。
 */

const diskBaselines = new Map();
const fileOperations = new Map();
const pendingMoves = new Set();

/** 判断路径是否在允许范围内。 */
const within = (key, root) => key === root || key.startsWith(`${root}/`);

/** 不同编辑器实例对同一路径的读写串行执行。移动目录期间，新请求也必须等待路径迁移。 */
export function withFileOperation(path, operation) {
  const key = explorerPathKey(path);
  const before = [];
  if (fileOperations.has(key)) before.push(fileOperations.get(key));
  for (const move of pendingMoves) {
    if (move.roots.some((root) => within(key, root))) before.push(move.done);
  }
  const result = Promise.all(before).then(() => operation());
  const settled = result.then(
    () => {},
    () => {},
  );
  fileOperations.set(key, settled);
  settled.then(() => {
    if (fileOperations.get(key) === settled) fileOperations.delete(key);
  });
  return result;
}

/**
 * 等源和目标树下的读写结束，再执行原生移动和内存路径迁移。
 * 在等待前同步登记占用，避免慢盘写入在改名后重新创建旧目录。
 * 回调内不能等待同一路径的队列，也不应包含冲突选择等用户交互。
 * @param {string[]} paths 本次操作可能影响的文件或目录路径。
 * @param {() => Promise<unknown>} operation 包含状态迁移的单次磁盘操作。
 */
export function withFileMove(paths, operation) {
  const roots = paths.map(explorerPathKey).filter(Boolean);
  const before = [];
  for (const [key, done] of fileOperations) {
    if (roots.some((root) => within(key, root))) before.push(done);
  }
  for (const move of pendingMoves) {
    if (roots.some((a) => move.roots.some((b) => within(a, b) || within(b, a))))
      before.push(move.done);
  }
  const result = Promise.all(before).then(() => operation());
  /** 释放文件操作占用的状态。 */
  const release = () => {
    pendingMoves.delete(move);
  };
  const move = { roots, done: result.then(release, release) };
  pendingMoves.add(move);
  return result;
}

/** 剔除无效的数值字段。 */
function finiteNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/** 统一桌面、监听器和 Android 的文件元数据，修改时间一律用毫秒。 */
export function normalizeFileMetadata(metadata = {}) {
  const preciseModified =
    metadata.modifiedMs ?? metadata.modified_ms ?? metadata.modifiedAt ?? metadata.modified_at;
  const legacySeconds = metadata.modified;
  return {
    modifiedAt:
      preciseModified != null ? finiteNumber(preciseModified) : finiteNumber(legacySeconds) * 1000,
    size: finiteNumber(metadata.size),
  };
}

/** 打开、重载、确认外部版本或保存后，记住本次磁盘正文。 */
export function rememberDiskBaseline(path, content, metadata = {}) {
  if (!path || typeof content !== 'string') return null;
  const snapshot = {
    path,
    content,
    ...normalizeFileMetadata(metadata),
  };
  diskBaselines.set(path, snapshot);
  return snapshot;
}

/** 读取该路径上一次确认的磁盘版本。没有记录时返回 null。 */
export function getDiskBaseline(path) {
  return path ? diskBaselines.get(path) || null : null;
}

/** 文件不再使用时释放内存中的磁盘正文。 */
export function forgetDiskBaseline(path) {
  if (path) diskBaselines.delete(path);
}

/** 原文件移动后迁移三方比较基线，保留原时间和大小。未记录基线时不创建虚构版本。 */
export function moveDiskBaseline(oldPath, newPath) {
  if (!oldPath || !newPath || oldPath === newPath) return;
  const current = diskBaselines.get(oldPath);
  diskBaselines.delete(oldPath);
  if (current) diskBaselines.set(newPath, { ...current, path: newPath });
}

/**
 * 元数据只供快速判断。时间或大小变化后仍需读盘比较正文才能确认冲突。
 */
export function metadataMatchesBaseline(path, metadata = {}) {
  const baseline = getDiskBaseline(path);
  if (!baseline) return false;
  const current = normalizeFileMetadata(metadata);
  if (!baseline.modifiedAt || !current.modifiedAt) return false;
  return baseline.modifiedAt === current.modifiedAt && baseline.size === current.size;
}

/**
 * 判断三个正文版本的关系。磁盘仍等于基线时为 unchanged，双方内容一致为
 * converged，只有磁盘变化为 external-only，两侧各有不同修改时才是 conflict。
 */
export function classifyFileVersions({ baseContent, editorContent, diskContent }) {
  const base = typeof baseContent === 'string' ? baseContent : '';
  const editor = typeof editorContent === 'string' ? editorContent : '';
  const disk = typeof diskContent === 'string' ? diskContent : '';

  if (disk === base) return 'unchanged';
  if (disk === editor) return 'converged';
  if (editor === base) return 'external-only';
  return 'conflict';
}

/** 清空进程内的基线。仅供重置和测试使用，基线不会持久化。 */
export function clearDiskBaselines() {
  diskBaselines.clear();
}
