/** @file 解析 Markdown 中的图片和链接路径，处理本地资源读取与临时对象地址的生命周期。 */

import { rememberImageBaseline, watchImageFile } from '@/services/imageFileEvents';
import { rasterImageType, writableImageType } from './imageFileTypes';
import { invoke } from '@utils/tauriInvoke';

const EXTERNAL_SRC_RE = /^(?:https?:|\/\/|data:|blob:|tauri:|asset:|content:|#)/i;
const EXTERNAL_LINK_RE = /^(?:https?:|mailto:|tel:|sms:|data:|blob:|javascript:|tauri:|asset:)/i;
const SAFE_MARKDOWN_PROTOCOL_RE = /^(?:https?|ircs?|mailto|xmpp)$/i;
const DATA_IMAGE_URI_RE = /^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i;
const WINDOWS_DRIVE_PATH_RE = /^[A-Z]:[\\/]/i;
const SAFE_IMAGE_PROTOCOL_RE = /^(?:file|blob|asset|tauri|content):/i;
const LINE_HINT_RE = /(?:^|[\s([{\u3000])L\s*(\d+)(?:\s*[~-]\s*(\d+))?/i;

/** 供图片清理规则使用的协议名称。是否放行具体的 data URI 还取决于图片地址过滤。 */
export const ALLOWED_IMAGE_PROTOCOLS = ['http', 'https', 'data', 'file', 'blob', 'asset', 'tauri', 'content'];

/**
 * 检查地址是否具有图片类型的 data URI 前缀，不解码或校验实际图片内容。
 * @param {unknown} value 待检查的地址。
 * @returns {boolean} 去除首尾空白后是否以 data:image/ 类型和数据分隔符开头。
 */
export function isDataImageUri(value) {
  return typeof value === 'string' && DATA_IMAGE_URI_RE.test(value.trim());
}

/**
 * 将 Windows 盘符绝对路径转换为 file:/// 地址，避免清理器把盘符识别为协议。
 * @param {string} value 带盘符的绝对路径。
 * @returns {string} 正斜杠分隔的地址，对路径中的井号和问号单独编码。
 */
function windowsPathToFileUrl(value) {
  const normalized = String(value || '').replace(/\\/g, '/');
  return `file:///${encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
}

/**
 * 在 rehype-sanitize 之前规范图片地址，保留带盘符的 Windows 本地图片。
 * @returns {Function} 原地遍历语法树的转换器，仅重写 img 元素中匹配盘符路径的 src。
 */
export function rehypeNormalizeImageSrc() {
  return (tree) => {
    /** 遍历文档资源节点并解析引用地址。 */
    const visit = (node) => {
      if (!node) return;
      if (node.type === 'element' && node.tagName === 'img' && typeof node.properties?.src === 'string') {
        const trimmed = node.properties.src.trim();
        if (WINDOWS_DRIVE_PATH_RE.test(trimmed)) {
          node.properties.src = windowsPathToFileUrl(trimmed);
        }
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) visit(child);
      }
    };
    visit(tree);
  };
}

/**
 * 按 react-markdown 的基础协议规则过滤地址，允许相对地址和已列明的协议。
 * @param {string} value 原始地址。
 * @returns {string} 通过检查时保留原值，否则返回空字符串。
 */
function defaultSafeUrl(value) {
  const colon = value.indexOf(':');
  const questionMark = value.indexOf('?');
  const numberSign = value.indexOf('#');
  const slash = value.indexOf('/');
  if (
    colon === -1 ||
    (slash !== -1 && colon > slash) ||
    (questionMark !== -1 && colon > questionMark) ||
    (numberSign !== -1 && colon > numberSign) ||
    SAFE_MARKDOWN_PROTOCOL_RE.test(value.slice(0, colon))
  ) {
    return value;
  }
  return '';
}

/**
 * 为 react-markdown 过滤地址。仅对 img 的 src 额外允许图片 data URI、本地资源协议及盘符路径。
 * @param {string} url 待处理的地址。
 * @param {string} key 所在属性名，如 src 或 href。
 * @param {{tagName?:string}} node 属性所属的元素。
 * @returns {string} 允许的地址，被拒绝时返回空字符串。
 */
export function markdownUrlTransform(url, key, node) {
  const raw = String(url || '');
  const trimmed = raw.trim();
  if (key === 'src' && node?.tagName === 'img') {
    if (isDataImageUri(trimmed)) return trimmed;
    if (SAFE_IMAGE_PROTOCOL_RE.test(trimmed) || WINDOWS_DRIVE_PATH_RE.test(trimmed)) return trimmed;
  }
  return defaultSafeUrl(raw);
}

const MIME_BY_EXT = {
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
};

/** 判断图片地址是否为空或可直接交给浏览器和宿主处理，从而跳过二进制读取。 */
function isExternalSrc(src) {
  return !src || EXTERNAL_SRC_RE.test(src);
}

/**
 * 判断是否已经是可直接访问的本地绝对路径。
 */
function isAbsolutePath(src) {
  return /^[A-Z]:[\\/]/i.test(src) || src.startsWith('/') || src.startsWith('\\\\');
}

/**
 * 把 `file://` URL 还原成平台本地路径，便于后续统一拼接。
 */
function fileUrlToPath(src) {
  if (!/^file:/i.test(src || '')) return src;
  try {
    const url = new URL(src);
    const pathname = decodeURIComponent(url.pathname || '');
    if (url.hostname) return `\\\\${url.hostname}${pathname.replace(/\//g, '\\')}`;
    if (/^\/[A-Z]:\//i.test(pathname)) return pathname.slice(1).replace(/\//g, '\\');
    return pathname;
  } catch (_) {
    return src.replace(/^file:\/\//i, '');
  }
}

/**
 * 取出路径的目录部分。
 */
function dirname(path) {
  if (!path || typeof path !== 'string') return '';
  const idx = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return idx >= 0 ? path.slice(0, idx) : '';
}

/**
 * 以平台分隔符拼接本地路径并做归一化。
 */
function joinPath(base, child) {
  if (!base) return child;
  const sep = base.includes('\\') ? '\\' : '/';
  return normalizeLocalPath(`${base.replace(/[\\/]+$/, '')}${sep}${child.replace(/^[\\/]+/, '')}`, sep);
}

/**
 * 规整本地路径中的 `.`、`..` 与多余分隔符。
 */
function normalizeLocalPath(path, sep = path.includes('\\') ? '\\' : '/') {
  const drive = /^[A-Z]:/i.exec(path)?.[0] || '';
  const unc = path.startsWith('\\\\');
  const absolute = path.startsWith('/') || !!drive || unc;
  const rest = drive ? path.slice(drive.length) : path;
  const parts = rest.split(/[\\/]+/);
  const out = [];

  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length > (unc ? 2 : 0) && out[out.length - 1] !== '..') out.pop();
      else if (!absolute) out.push(part);
      continue;
    }
    out.push(part);
  }

  if (drive) return `${drive}${sep}${out.join(sep)}`;
  if (unc) return `\\\\${out.join(sep)}`;
  return `${absolute ? sep : ''}${out.join(sep)}`;
}

/**
 * 根据文件扩展名推断图片 MIME。
 */
function mimeFromPath(path) {
  const clean = (path || '').split(/[?#]/)[0];
  const ext = clean.includes('.') ? clean.split('.').pop().toLowerCase() : '';
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

/**
 * 将相对图片地址按本地文档所在目录拼接，file 地址先还原为本地路径。
 * 外部资源直接保留。缺少本地文档基准时，相对地址保持原样。
 * @param {string} src 图片原始地址。
 * @param {string} [documentPath] 当前 Markdown 文件的完整路径。
 * @returns {string} 解析后的资源地址，不检查文件是否存在。
 */
export function resolveMarkdownAssetPath(src, documentPath) {
  const normalizedSrc = fileUrlToPath(src);
  if (!normalizedSrc || isExternalSrc(normalizedSrc)) return normalizedSrc;
  let decodedSrc = normalizedSrc;
  try {
    if (!/^file:/i.test(src)) decodedSrc = decodeURI(normalizedSrc);
  } catch {
    /* 保留无法解码的原始相对路径 */
  }
  if (isAbsolutePath(decodedSrc)) return decodedSrc;
  if (!documentPath || documentPath.startsWith('content://') || /^[a-z][a-z\d+.-]*:\/\//i.test(documentPath)) return src;
  return joinPath(dirname(documentPath), decodedSrc);
}

/**
 * 区分交给宿主打开的目标与外部链接。仅含锚点时单独返回 hash，相对文件需要本地文档作为基准。
 * internal 表示打开方式，调用方仍需对外部链接进行协议检查。
 * @param {string} href Markdown 链接地址。
 * @param {string} [documentPath] 当前 Markdown 文件的完整路径。
 * @returns {{path:string,internal:boolean,hash:string}} 目标地址、是否由宿主处理和不含井号的锚点。
 */
export function resolveMarkdownLinkPath(href, documentPath) {
  const normalizedHref = fileUrlToPath((href || '').trim());
  if (!normalizedHref) {
    return { path: '', internal: false, hash: '' };
  }
  if (normalizedHref.startsWith('#')) {
    return { path: '', internal: false, hash: normalizedHref.slice(1) };
  }
  if (EXTERNAL_LINK_RE.test(normalizedHref)) {
    return { path: normalizedHref, internal: false, hash: '' };
  }

  const [pathWithQuery = '', hash = ''] = normalizedHref.split('#', 2);
  const [pathPart = ''] = pathWithQuery.split('?', 1);
  let decodedPath;
  try { decodedPath = decodeURIComponent(pathPart); } catch { decodedPath = pathPart; }
  if (!decodedPath) {
    return { path: '', internal: false, hash };
  }
  if (decodedPath.startsWith('content://') || /^[a-z][a-z\d+.-]*:\/\//i.test(decodedPath) || isAbsolutePath(decodedPath)) {
    return { path: decodedPath, internal: true, hash };
  }
  if (!documentPath || documentPath.startsWith('content://') || /^[a-z][a-z\d+.-]*:\/\//i.test(documentPath)) {
    return { path: normalizedHref, internal: false, hash };
  }
  return {
    path: joinPath(dirname(documentPath), decodedPath),
    internal: true,
    hash,
  };
}

/**
 * 从链接文字、图片替代文本等内容中提取首个行号提示，支持 L12、L12-20 和 L12~20。
 * @param {string} value 要检查的文本。
 * @returns {{line:number,endLine:number}|null} 行号从 1 开始，缺少有效结束行时沿用起始行，起始行无效时返回 null。
 */
export function parseMarkdownLineHint(value) {
  const match = String(value || '').match(LINE_HINT_RE);
  if (!match) return null;
  const line = Number(match[1] || 0);
  const endLine = Number(match[2] || 0);
  if (!Number.isFinite(line) || line <= 0) return null;
  return {
    line,
    endLine: Number.isFinite(endLine) && endLine > 0 ? endLine : line,
  };
}

/**
 * 把 base64 字符串转换成可生成 Blob 的二进制数组。
 */
function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * 读取本地图片并为二进制内容生成 Blob 地址，外部图片沿用原地址。读取失败时返回解析后的路径。
 * @param {string} src 图片原始地址。
 * @param {string} [documentPath] 当前 Markdown 文件的完整路径。
 * @returns {Promise<{src:string,objectUrl:string|null,blob?:Blob,original?:object}>} 可设置到 img 的地址。objectUrl 非空时，调用方应在用完后调用 URL.revokeObjectURL 释放它。
 */
export async function loadMarkdownImageSrc(src, documentPath) {
  const target = resolveMarkdownAssetPath(src, documentPath);
  if (!target || isExternalSrc(target)) return { src: target, objectUrl: null };

  try {
    const result = await invoke('read_binary_file', { path: target });
    const bytes = base64ToBytes(result.content_base64 || '');
    const type = rasterImageType(target);
    const blob = new Blob([bytes], { type: type || result.mime_type || mimeFromPath(target) });
    const objectUrl = URL.createObjectURL(blob);
    const original = isAbsolutePath(target) && type && writableImageType(type, bytes)
      ? { path: target, type, baseline: blob } : undefined;
    rememberImageBaseline(target, blob);
    return { src: objectUrl, objectUrl, blob, original };
  } catch (_) {
    return { src: target, objectUrl: null };
  }
}

/** 每个显示位置单独管理对象地址，覆盖时从写入的文件数据更新，不额外读盘。 */
export function watchMarkdownImage(address, documentPath, receive) {
  let disposed = false;
  let objectUrl;
  let unsubscribe;
  const path = resolveMarkdownAssetPath(address, documentPath);
  let replaced = false;
  if (path && !isExternalSrc(path)) {
    unsubscribe = watchImageFile(path, (blob, type) => {
      replaced = true;
      const previous = objectUrl;
      objectUrl = blob ? URL.createObjectURL(blob) : null;
      const original = type && isAbsolutePath(path) ? { path, type, baseline: blob } : undefined;
      receive({ src: objectUrl || path, objectUrl, original });
      if (previous) URL.revokeObjectURL(previous);
    });
  }
  loadMarkdownImageSrc(address, documentPath).then((result) => {
    // 初始读盘晚于保存完成时，以已发布的内容为准。
    if (disposed || replaced) {
      if (result.objectUrl) URL.revokeObjectURL(result.objectUrl);
      return;
    }
    objectUrl = result.objectUrl;
    receive(result);
  });
  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  };
}

/** 在 Markdown 节点被复用、更换地址或删除时，同步释放对应的图片订阅及临时 URL。 */
export function createMarkdownImageHydrator(container, documentPath) {
  const active = new Map();

  /** 重新加载受文件变更影响的本地资源。 */
  function refresh() {
    const images = new Set(container.querySelectorAll('.milkdown-editor img[src]'));
    for (const [img, stop] of active) {
      if (!images.has(img)) {
        stop();
        active.delete(img);
      }
    }
    for (const img of images) {
      const currentSrc = img.getAttribute('src');
      const { mokiObjectUrl, mokiOriginalSrc, mokiResolvedSrc } = img.dataset;
      const rawSrc = currentSrc === mokiObjectUrl ? mokiOriginalSrc : currentSrc;
      if (active.has(img) && currentSrc === (mokiObjectUrl || mokiResolvedSrc)) continue;
      active.get(img)?.();
      active.delete(img);
      if (!rawSrc) continue;
      // 折叠内容可能包含大动图。首次展开前不读盘，已加载的图片收起后继续复用。
      if (img.closest('details:not([open]) > [data-moki-details-body]')) continue;
      delete img.dataset.mokiObjectUrl;
      img.dataset.mokiOriginalSrc = rawSrc;
      img.dataset.mokiResolvedSrc = rawSrc;
      img.dataset.startupPending = '';

      const stop = watchMarkdownImage(rawSrc, documentPath, ({ src, objectUrl }) => {
        if (!img.isConnected || img.dataset.mokiOriginalSrc !== rawSrc) return;
        // 在下一帧刷新订阅前节点可能已经切换到另一张图。
        const latest = img.getAttribute('src');
        if (latest !== rawSrc && latest !== img.dataset.mokiObjectUrl && latest !== img.dataset.mokiResolvedSrc) return;
        delete img.dataset.startupPending;
        if (objectUrl) img.dataset.mokiObjectUrl = objectUrl;
        else delete img.dataset.mokiObjectUrl;
        img.dataset.mokiResolvedSrc = objectUrl ? rawSrc : src;
        if (latest !== src) img.src = src;
      });
      active.set(img, stop);
    }
  }

  /** 原生 toggle 不冒泡，捕获展开事件后再解析其中可见的 Markdown 图片。 */
  function onToggle(event) {
    if (event.target.matches?.('details[open]')) refresh();
  }
  container.addEventListener('toggle', onToggle, true);
  /** 释放资源监听器与临时地址。 */
  function dispose() {
    container.removeEventListener('toggle', onToggle, true);
    for (const stop of active.values()) stop();
    active.clear();
  }
  return { refresh, dispose };
}
