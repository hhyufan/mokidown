import i18n from '@/i18n';
import useNotificationStore from '@store/useNotificationStore';
import { imageUrl } from '@utils/imageSource';
import { invoke } from '@tauri-apps/api/core';

/** 仅当选区恰好覆盖单张图片时返回其地址，其他选区返回空字符串。 */
export function selectedImageSource({ doc, selection }) {
  if (selection.empty) return '';
  const node = selection.node ?? doc.nodeAt(selection.from);
  return node?.type.name === 'image' && node.nodeSize === selection.to - selection.from
    ? node.attrs.src
    : '';
}

/** 将图片转换为 PNG 数据。 */
async function pngBlob(src, documentPath) {
  // 统一解码为位图再编码 PNG，兼容缺少 MIME 类型的响应和 JPEG、WebP、SVG 等格式。
  const { url, objectUrl } = await imageUrl(src, documentPath);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    const png = await new Promise((resolve, reject) => {
      canvas.toBlob((png) => {
        if (png) resolve(png);
        else reject(new Error('Unable to encode clipboard image'));
      }, 'image/png');
    });
    return { png, canvas };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

/** 将图片字节编码成文本。 */
function asBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    /** 返回读取到的图片数据。 */
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
    /** 传播图片读取失败。 */
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** 生成系统剪贴板可用的位图。 */
function clipboardBitmap(canvas) {
  const { width, height } = canvas;
  if (width * height * 4 > 16 * 1024 * 1024) return null;
  const header = new DataView(new ArrayBuffer(124));
  header.setUint32(0, header.byteLength, true);
  header.setInt32(4, width, true);
  header.setInt32(8, -height, true);
  header.setUint16(12, 1, true);
  header.setUint16(14, 32, true);
  header.setUint32(16, 3, true); // BI_BITFIELDS
  header.setUint32(20, width * height * 4, true);
  header.setUint32(40, 0x00ff0000, true);
  header.setUint32(44, 0x0000ff00, true);
  header.setUint32(48, 0x000000ff, true);
  header.setUint32(52, 0xff000000, true);
  header.setUint32(56, 0x73524742, true); // LCS_sRGB
  header.setUint32(108, 4, true); // LCS_GM_IMAGES
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i];
    data[i] = data[i + 2];
    data[i + 2] = red;
  }
  return new Blob([header.buffer, data]);
}

/** 桌面端只允许 img 加载 data: 和 blob:，复制时直接解码或读取已加载的文件。 */
async function readSvg(src, documentPath) {
  let markup;
  if (/^data:/i.test(src)) {
    const comma = src.indexOf(',');
    const content = decodeURIComponent(src.slice(comma + 1));
    markup = /;base64$/i.test(src.slice(0, comma))
      ? new TextDecoder().decode(Uint8Array.from(atob(content), (char) => char.charCodeAt(0)))
      : content;
  } else {
    const { url, objectUrl, blob } = await imageUrl(src, documentPath);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    markup = blob ? await blob.text() : await (await fetch(url)).text();
  }
  const root = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg')
    throw new Error('Invalid SVG');
  return markup;
}

/** 纯文本粘贴得到完整 XML，同时为支持 SVG 剪贴板类型的绘图软件提供矢量内容。 */
async function copySvg(markup) {
  const svgType = 'image/svg+xml';
  if (window.ClipboardItem?.supports?.(svgType) && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        [svgType]: new Blob([markup], { type: svgType }),
        'text/plain': new Blob([markup], { type: 'text/plain' }),
      })]);
      return;
    } catch {
      // 部分 WebView 声明支持 SVG，却只允许写入文本。
    }
  }
  await navigator.clipboard.writeText(markup);
}

/** 默认复制 PNG。链接保留 Markdown 原地址，Mermaid 直接使用打开预览时捕获的矢量内容。 */
export async function copyMarkdownImage(src, documentPath, { format = 'image', svgMarkup } = {}) {
  const { notify } = useNotificationStore.getState();
  if (format === 'link' || format === 'svg') {
    try {
      if (format === 'link') await navigator.clipboard.writeText(src);
      else await copySvg(svgMarkup || await readSvg(src, documentPath));
      notify('success', i18n.t('preview.copiedToClipboard'), '', 2200);
    } catch (error) {
      notify('error', i18n.t('preview.copyFailed'), error?.message, 3000);
    }
    return;
  }
  const image = pngBlob(src, documentPath);
  void image.catch(() => {});
  try {
    try {
      if (!navigator.clipboard?.write || !window.ClipboardItem)
        throw new Error('Clipboard unavailable');
      // 先提交写入请求，再等待解码完成，避免用户激活状态过期。
      const png = image.then((result) => result.png);
      void png.catch(() => {});
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    } catch (error) {
      if (!window.__TAURI_INTERNALS__ || !/Windows/i.test(navigator.userAgent)) throw error;
      const { png, canvas } = await image;
      const bitmap = clipboardBitmap(canvas);
      const [contentBase64, dibBase64] = await Promise.all([
        asBase64(png),
        bitmap ? asBase64(bitmap) : null,
      ]);
      await invoke('write_clipboard_image', { contentBase64, dibBase64 });
    }
    notify('success', i18n.t('media.imageCopied'), '', 2500);
  } catch {
    notify('error', i18n.t('media.imageCopyFailed'), '', 2500);
  }
}
