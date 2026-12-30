import { invoke } from '@utils/tauriInvoke';

/** 判断当前是否在支持原生菜单剪贴板读取的 Windows Tauri 窗口中。 */
export function hasNativeMenuClipboard() {
  return Boolean(window.__TAURI_INTERNALS__) && /^Win/i.test(navigator.platform);
}

/** 读取菜单粘贴所需的纯文本，Windows 原生路径跳过图片读取，其他环境调用浏览器接口。 */
export async function readMenuClipboardText() {
  if (!hasNativeMenuClipboard()) return navigator.clipboard.readText();
  const { text } = await invoke('read_clipboard_for_paste', { includeImage: false });
  return text;
}

/** 尝试补取原生剪贴板中的文件路径，接口不可用或读取失败时返回空数组。 */
export async function readNativeClipboardPaths() {
  if (!hasNativeMenuClipboard()) return [];
  try {
    const { paths } = await invoke('read_clipboard_for_paste', { includeImage: false });
    return paths ?? [];
  } catch {
    return [];
  }
}

/**
 * 读取菜单粘贴所需的文字和图片文件，同时保留平台可提供的路径、HTML 或 URI 列表。
 * 浏览器没有多格式读取能力时退回纯文本读取。
 */
export async function readMenuClipboard() {
  if (hasNativeMenuClipboard()) {
    const { text, image, paths, html } = await invoke('read_clipboard_for_paste', { includeImage: true });
    const files = image
      ? [new File([Uint8Array.from(atob(image.contentBase64), (byte) => byte.charCodeAt(0))], '', {
          type: image.mime,
        })]
      : [];
    return { text, files, paths, html };
  }
  if (!navigator.clipboard?.read) return { text: await readMenuClipboardText(), files: [] };

  const items = await navigator.clipboard.read();
  const files = [];
  for (const item of items) {
    const type = item.types.find((type) => type.startsWith('image/'));
    if (type) files.push(new File([await item.getType(type)], '', { type }));
  }
  /** 从剪贴板读取可粘贴的纯文本。 */
  const readText = async (type) => {
    const item = items.find((candidate) => candidate.types.includes(type));
    return item ? (await item.getType(type)).text() : '';
  };
  const [text, html, uriList] = await Promise.all(['text/plain', 'text/html', 'text/uri-list'].map(readText));
  return { text, html, uriList, files };
}
