import { open } from '@tauri-apps/plugin-dialog';
import useEditorStore from '@store/useEditorStore';
import useFileStore from '@store/useFileStore';
import { readImageFile } from '@utils/tauriApi';
import { isImageAddress, rasterImageType } from '@utils/imageFileTypes';
import { resolveMarkdownAssetPath } from '@utils/markdownAssets';

const MAX_PLUGIN_IMAGE_BYTES = 16 * 1024 * 1024;
const PICKER_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg'];

/** 将本地资源转换为可显示的数据地址。 */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    /** 读取完成后返回编码内容。 */
    reader.onload = () => resolve(String(reader.result || ''));
    /** 资源读取失败时结束等待。 */
    reader.onerror = () => reject(reader.error || new Error('Failed to encode image'));
    reader.readAsDataURL(blob);
  });
}

/** 提取文档所在目录。 */
function parentDir(filePath) {
  if (!filePath || typeof filePath !== 'string') return '';
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return idx >= 0 ? filePath.slice(0, idx) : '';
}

/** 将图片路径换算为相对文档路径。 */
function toRelativeDocumentPath(targetPath, documentPath) {
  const docDir = parentDir(documentPath);
  if (!docDir || !targetPath) return targetPath;
  /** 统一路径分隔符。 */
  const norm = (value) => value.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = norm(docDir);
  const full = norm(targetPath);
  const isWin = /^[a-z]:/i.test(base);
  const cmpBase = isWin ? base.toLowerCase() : base;
  const cmpFull = isWin ? full.toLowerCase() : full;
  if (cmpFull.startsWith(`${cmpBase}/`)) {
    return `./${full.slice(base.length + 1)}`;
  }
  return targetPath;
}

/**
 * 解析插件引用的图片资源。本地文件按文档目录、工作区、当前目录的优先级解析，超过 16 MiB 时拒绝读取结果。
 * @param {string} documentId 文档标签标识，缺省时使用当前标签。
 * @param {string} src 图片引用。已有的图片数据地址和 HTTP(S) 地址原样返回，不发起网络请求。
 * @param {string} [workspaceRoot] 无文档路径时使用的工作区根目录。
 * @returns {Promise<object>} dataUrl 和 resolvedPath，本地图片另带 MIME 类型。
 */
export async function readPluginImageAsset(documentId, src, workspaceRoot = '') {
  const raw = String(src || '').trim();
  if (!raw) throw new Error('Missing image source');
  if (/^(?:data:image\/|https?:\/\/)/i.test(raw)) {
    return { dataUrl: raw, resolvedPath: raw };
  }
  const state = useEditorStore.getState();
  const tab = state.tabs.find((item) => item.id === (documentId || state.activeTabId));
  const fallbackBase = workspaceRoot
    ? `${workspaceRoot.replace(/[\\/]+$/, '')}/index.txt`
    : useFileStore.getState().currentDir
      ? `${useFileStore.getState().currentDir.replace(/[\\/]+$/, '')}/index.txt`
      : '';
  const resolved = resolveMarkdownAssetPath(raw, tab?.path || fallbackBase);
  if (!resolved || !isImageAddress(resolved)) {
    throw new Error('Unsupported image asset path');
  }
  const mimeType = rasterImageType(resolved) || (/\.svg$/i.test(resolved) ? 'image/svg+xml' : '');
  const blob = await readImageFile(resolved, mimeType);
  if (blob.size > MAX_PLUGIN_IMAGE_BYTES) throw new Error('Image asset exceeds 16 MiB');
  const dataUrl = await blobToDataUrl(blob);
  return { dataUrl, mimeType: blob.type || mimeType, resolvedPath: resolved };
}

/**
 * 打开系统图片选择器，默认允许多选。仅将文档目录下的图片转换为相对路径，同时保留绝对路径。
 * @param {object} [options] 可指定基准文档 documentId、是否多选 multiple 和标题 title。
 * @returns {Promise<object[]>} 取消时返回空数组，最多处理 20 张。超限或预览失败的图片仍有路径，dataUrl 为空。
 */
export async function pickPluginImages({ documentId, multiple = true, title } = {}) {
  const selected = await open({
    multiple: Boolean(multiple),
    ...(title ? { title: String(title).slice(0, 120) } : {}),
    filters: [{ name: 'Images', extensions: PICKER_EXTENSIONS }],
  });
  if (!selected) return [];
  const paths = (Array.isArray(selected) ? selected : [selected]).filter(
    (item) => typeof item === 'string' && item,
  );
  const state = useEditorStore.getState();
  const tab = state.tabs.find((item) => item.id === (documentId || state.activeTabId));
  const results = [];
  for (const absolutePath of paths.slice(0, 20)) {
    const mimeType = rasterImageType(absolutePath) || (/\.svg$/i.test(absolutePath) ? 'image/svg+xml' : '');
    let dataUrl = '';
    try {
      const blob = await readImageFile(absolutePath, mimeType);
      if (blob.size <= MAX_PLUGIN_IMAGE_BYTES) dataUrl = await blobToDataUrl(blob);
    } catch {
      // 预览编码失败时保留路径，允许调用方继续引用该文件。
    }
    results.push({
      name: absolutePath.split(/[\\/]/).pop() || absolutePath,
      path: tab?.path ? toRelativeDocumentPath(absolutePath, tab.path) : absolutePath,
      absolutePath,
      mimeType,
      dataUrl,
    });
  }
  return results;
}
