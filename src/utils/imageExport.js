import { invoke } from '@utils/tauriInvoke';

export function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG'));
    }, 'image/png');
  });
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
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
