import { open } from '@tauri-apps/plugin-dialog';
import useEditorStore from '@store/useEditorStore';
import useFileStore from '@store/useFileStore';
import { readImageFile } from '@utils/tauriApi';
import { isImageAddress, rasterImageType } from '@utils/imageFileTypes';
import { resolveMarkdownAssetPath } from '@utils/markdownAssets';

const MAX_PLUGIN_IMAGE_BYTES = 16 * 1024 * 1024;
const PICKER_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg'];

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Failed to encode image'));
    reader.readAsDataURL(blob);
  });
}

function parentDir(filePath) {
  if (!filePath || typeof filePath !== 'string') return '';
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return idx >= 0 ? filePath.slice(0, idx) : '';
}

function toRelativeDocumentPath(targetPath, documentPath) {
  const docDir = parentDir(documentPath);
  if (!docDir || !targetPath) return targetPath;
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
      /* Caller still receives path if preview encoding fails. */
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
