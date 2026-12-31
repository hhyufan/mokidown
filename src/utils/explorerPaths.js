import { isSafUri } from './tauriApi';
import { explorerPathKey } from './pathUtils';
export { explorerPathKey };

/** 保留目录中已有行的位置，先补上本地新建行，再加入仅搜索可见的文件。分页目录由索引定位。 */
export function extraExplorerRows(items, created, matches) {
  if (!items || (!created.length && !matches?.length)) return created;
  const paths = new Set(items.map((file) => explorerPathKey(file.path)));
  return [...created, ...(matches || [])].filter((file) => {
    const key = explorerPathKey(file.path);
    if (paths.has(key)) return false;
    paths.add(key);
    return true;
  });
}

/**
 * 返回资源管理器可导航的上级目录，兼容本地路径、网络共享和 web 虚拟路径。
 * 到达根目录、没有上级或遇到不能按路径推断父级的 Android SAF 地址时返回空串。
 */
export function parentDirectory(path = '') {
  if (!path || isSafUri(path)) return '';
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  if (normalized.startsWith('web:')) {
    const parts = normalized.slice(6).split('/').filter(Boolean);
    return parts.length > 1 ? `web://${parts.slice(0, -1).join('/')}` : '';
  }
  if (/^[a-z]:$/i.test(normalized)) return '';
  if (normalized.startsWith('//')) {
    const parts = normalized.slice(2).split('/');
    return parts.length > 2 ? `\\\\${parts.slice(0, -1).join('\\')}` : '';
  }
  const split = normalized.lastIndexOf('/');
  if (split < 0) return '';
  const parent = normalized.slice(0, split);
  if (/^[a-z]:$/i.test(parent)) return `${parent}\\`;
  return path.includes('\\') ? parent.replace(/\//g, '\\') : parent || '/';
}
