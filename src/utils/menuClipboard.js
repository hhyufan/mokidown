import { invoke } from '@utils/tauriInvoke';

export function hasNativeMenuClipboard() {
  return Boolean(window.__TAURI_INTERNALS__) && /^Win/i.test(navigator.platform);
}

export async function readMenuClipboardText() {
  if (!hasNativeMenuClipboard()) return navigator.clipboard.readText();
  const { text } = await invoke('read_clipboard_for_paste', { includeImage: false });
  return text;
}

export async function readNativeClipboardPaths() {
  if (!hasNativeMenuClipboard()) return [];
  try {
    const { paths } = await invoke('read_clipboard_for_paste', { includeImage: false });
    return paths ?? [];
  } catch {
    return [];
  }
}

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
  const readText = async (type) => {
    const item = items.find((candidate) => candidate.types.includes(type));
    return item ? (await item.getType(type)).text() : '';
  };
  const [text, html, uriList] = await Promise.all(['text/plain', 'text/html', 'text/uri-list'].map(readText));
  return { text, html, uriList, files };
}
