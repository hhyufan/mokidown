import { loadMarkdownImageSrc } from '@utils/markdownAssets';
import { invoke } from '@tauri-apps/api/core';

/** 将本地、内嵌及远程图片解析为可供画布读取的地址，由调用方释放临时 URL。 */
export async function imageUrl(src, documentPath) {
  const remote = /^(?:https?:\/\/|\/\/)/i.test(src);
  if (remote) src = new URL(src, window.location.href).href;
  const { src: url, objectUrl } = await loadMarkdownImageSrc(src, documentPath);
  // 本地和内嵌图片已有可显示的地址。再次请求会额外要求 connect-src 权限，img-src 许可并不足够。
  if (!remote) return { url, objectUrl };
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Image request failed: ${response.status}`);
    const image = URL.createObjectURL(await response.blob());
    return { url: image, objectUrl: image };
  } catch (error) {
    if (!remote || !window.__TAURI_INTERNALS__) throw error;
    // 部分图床允许用 <img> 展示，但拒绝 WebView 直接请求。
    const result = await invoke('download_clipboard_image', { url: src });
    const bytes = Uint8Array.from(atob(result.content_base64), (char) => char.charCodeAt(0));
    const image = URL.createObjectURL(new Blob([bytes], { type: result.mime_type }));
    return { url: image, objectUrl: image };
  }
}

/** 先试读单像素，避免跨域图片在用户完成标注之后才报画布不可导出。 */
export async function editableImage(image) {
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const context = probe.getContext('2d');
  try {
    context.drawImage(image, 0, 0, 1, 1);
    context.getImageData(0, 0, 1, 1);
    return image;
  } catch (error) {
    if (error.name !== 'SecurityError') throw error;
  }

  const src = image.currentSrc || image.src;
  if (!/^https?:/i.test(src)) throw new Error('Image is not readable');
  const { url, objectUrl } = await imageUrl(src);
  try {
    const local = new Image();
    local.src = url;
    await local.decode();
    probe.width = 1;
    context.drawImage(local, 0, 0, 1, 1);
    context.getImageData(0, 0, 1, 1);
    return local;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
