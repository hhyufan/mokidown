import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import { openExternal } from '@utils/tauriApi';

/** 仅接受可解析的 HTTP、HTTPS 和邮件链接。相对路径返回 null，留给文档内的链接处理。 */
export function externalLink(value) {
  const text = String(value || '').trim();
  if (!/^(https?:|mailto:)/i.test(text)) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'mailto:' || url.hostname ? url.href : null;
  } catch { return null; }
}

/**
 * 按设置在编辑器标签中打开网页，其余链接交给系统。
 * 允许浏览器回退且不在 Tauri 中时，改为打开隔离的新窗口。
 */
export async function openEditorLink(url, { browserFallback = false } = {}) {
  if (/^https?:\/\//i.test(url) && useConfigStore.getState().openLinksInEditor) {
    useEditorStore.getState().openWebTab(url);
    return;
  }
  if (browserFallback && !window.__TAURI_INTERNALS__) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  return openExternal(url);
}
