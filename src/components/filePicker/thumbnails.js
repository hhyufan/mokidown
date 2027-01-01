import { invoke } from '@tauri-apps/api/core';

const formats = /\.(?:jpe?g|jfif|png|gif|bmp|webp|tiff?|avif|heic|heif|ico|svg|jxl|dng)$/i;

/** 目录、非图片以及快捷方式不触发图像提取。 */
export function canPreview(file) {
  return Boolean(file && !file.is_dir && formats.test(file.name));
}

/** 每个对话框独享一份有容量上限的缓存。最多并发四个提取任务，离屏后移除尚未执行的请求。 */
export function createThumbnailLoader() {
  const cache = new Map();
  const queue = new Map();
  const running = new Map();
  let bytes = 0;

  /** 只接受完整的 RGBA 像素，拒绝截断的响应和异常尺寸。 */
  function decode(buffer) {
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 12) return null;
    const view = new DataView(buffer);
    const width = view.getUint32(0, true);
    const height = view.getUint32(4, true);
    if (!width || !height || width > 1024 || height > 1024 || width * height * 4 + 8 !== buffer.byteLength) return null;
    return new ImageData(new Uint8ClampedArray(buffer, 8), width, height);
  }

  /** 优先加载当前预览，缩略图按可视列表顺序处理。 */
  function drain() {
    while (running.size < 4 && queue.size) {
      const task = [...queue.values()].find((job) => job.edge === 512) || queue.values().next().value;
      const { key, edge, path, listeners } = task;
      queue.delete(key);
      running.set(key, task);
      void invoke('picker_thumbnail', { path, edge }).then(decode).catch(() => null).then((pixels) => {
        if (!pixels) return;
        cache.set(key, pixels);
        bytes += pixels.data.byteLength;
        while (bytes > 16 * 1024 * 1024) {
          const first = cache.keys().next().value;
          bytes -= cache.get(first).data.byteLength;
          cache.delete(first);
        }
        for (const receive of listeners) receive(pixels);
      }).finally(() => { running.delete(key); drain(); });
    }
  }

  /** 根据路径、修改时间、大小与目标尺寸合并同一图片的重复请求。 */
  function subscribe(file, edge, receive) {
    const key = [file.path, file.modified, file.size, edge].join('\0');
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      receive(cached);
      return;
    }
    const task = running.get(key) || queue.get(key) || { key, path: file.path, edge, listeners: new Set() };
    task.listeners.add(receive);
    if (!running.has(key)) queue.set(key, task);
    drain();
    return () => {
      task.listeners.delete(receive);
      if (!task.listeners.size) queue.delete(key);
    };
  }
  return subscribe;
}
