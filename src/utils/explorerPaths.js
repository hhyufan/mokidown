import { isSafUri } from './tauriApi';
export { explorerPathKey } from './pathUtils';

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
