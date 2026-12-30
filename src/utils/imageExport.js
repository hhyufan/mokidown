import { invoke } from '@utils/tauriInvoke';

/** 将画布编码为 PNG，保留透明通道。 */
export function canvasToPngBlob(canvas) {
  return canvasToImageBlob(canvas, 'image/png');
}

/** 按指定图像格式编码画布。单独构造 BMP 文件头，并拒绝浏览器静默回退到其他格式。 */
export function canvasToImageBlob(canvas, type) {
  if (type === 'image/bmp') {
    const dib = canvasToWindowsDib(canvas);
    if (!dib) return Promise.reject(new Error('BMP is too large'));
    const header = new DataView(new ArrayBuffer(14));
    header.setUint16(0, 0x4d42, true);
    header.setUint32(2, dib.size + 14, true);
    header.setUint32(10, 14 + 124, true);
    return Promise.resolve(new Blob([header.buffer, dib], { type }));
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob?.type === type) resolve(blob);
      else reject(new Error('Failed to encode ' + type));
    }, type, 0.96);
  });
}

/** 读取二进制文件并返回去掉数据地址前缀的 Base64 内容。 */
export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    /** 读取转换完成的图片数据地址。 */
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
    /** 将文件读取错误转交图片导出流程。 */
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** 桌面使用系统保存对话框，浏览器使用同一份图片数据下载。取消不触发成功提示。 */
export async function saveImageBlob(blob, suggestedName) {
  const format = blob.type === 'image/svg+xml' ? 'svg' : 'png';
  if (window.__TAURI_INTERNALS__) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const path = await save({
      defaultPath: suggestedName,
      filters: [{ name: format.toUpperCase() + ' Image', extensions: [format] }],
    });
    if (!path) return { saved: false, path: null };
    const contentBase64 = await blobToBase64(blob);
    await invoke('write_binary_file', { path, contentBase64 });
    return { saved: true, path };
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = suggestedName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { saved: true, path: suggestedName };
}

/** 把画布像素编码成 Windows 剪贴板所需的 DIB 位图。 */
function canvasToWindowsDib(canvas) {
  const { width, height } = canvas;
  if (!width || !height || width * height * 4 > 32 * 1024 * 1024) return null;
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

/**
 * 将画布复制到系统剪贴板（优先 Web Clipboard，Windows Tauri 回退原生 PNG+DIB）。
 */
export async function copyImageCanvas(canvas) {
  const png = await canvasToPngBlob(canvas);
  try {
    if (!navigator.clipboard?.write || typeof window.ClipboardItem !== 'function') {
      throw new Error('Clipboard image API unavailable');
    }
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': png })]);
  } catch (error) {
    if (!window.__TAURI_INTERNALS__ || !/Windows/i.test(navigator.userAgent)) throw error;
    const dib = canvasToWindowsDib(canvas);
    const [contentBase64, dibBase64] = await Promise.all([
      blobToBase64(png),
      dib ? blobToBase64(dib) : null,
    ]);
    await invoke('write_clipboard_image', { contentBase64, dibBase64 });
  }
  return png;
}
