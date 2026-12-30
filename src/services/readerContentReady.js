import { afterPaint } from './readerOpening';

/** 每轮检查共用一次视口测量。首屏仍有待渲染节点时，等布局更新后再筛选图片。 */
function visibleImages(root) {
  let viewport;
  /** 检查阅读内容是否已实际显示。 */
  const visible = (element) => {
    viewport ??= root.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return box.bottom >= viewport.top && box.top <= viewport.bottom;
  };
  for (const element of root.querySelectorAll('[data-reader-pending]')) {
    if (visible(element)) return null;
  }
  return [...root.querySelectorAll('img')].filter(visible);
}

/** 无 DOM 变动时也定期复查布局。取消或超时后立即停止观察，不等下一轮轮询。 */
function waitForUpdate(root, signal) {
  return new Promise((resolve) => {
    const observer = new MutationObserver(done);
    observer.observe(root, { subtree: true, childList: true, attributes: true });
    const timer = setTimeout(done, 100);
    signal.addEventListener('abort', done);
    /** 标记阅读页面可交接。 */
    function done() {
      clearTimeout(timer);
      observer.disconnect();
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

/**
 * 等待阅读器首屏的异步内容、可见图片和字体就绪。屏幕外的懒加载媒体不会阻塞首屏。
 * @param {Element} root 阅读器视口，按元素与视口的纵向交集判断可见性。
 * @param {AbortSignal} [signal] 文档切换时用于中止本次等待。
 * @param {number} [timeoutMs=5000] 资源等待上限，超时后仍执行布局或绘制步骤，允许显示已可读的正文。
 */
export async function waitForReaderContent(root, signal, timeoutMs = 5000) {
  signal?.throwIfAborted();
  // 超时只结束资源等待，文档切换还要取消后续绘制。
  const resources = new AbortController();
  /** 终止就绪探测。 */
  const stop = () => resources.abort();
  const timeout = setTimeout(stop, timeoutMs);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    while (!resources.signal.aborted) {
      const images = visibleImages(root);
      if (!images) {
        await waitForUpdate(root, resources.signal);
        continue;
      }
      // 浏览器无法取消已提交的解码。停止等待后不再启动后续阶段。
      const interrupted = new Promise((resolve) => {
        resources.signal.addEventListener('abort', resolve, { once: true });
      });
      const decodes = images.map((image) => {
        image.loading = 'eager';
        return image.decode?.().catch(() => {});
      });
      await Promise.race([Promise.all(decodes), interrupted]);
      if (!resources.signal.aborted) await Promise.race([document.fonts?.ready, interrupted]);
      break;
    }
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', stop);
    resources.abort();
  }

  signal?.throwIfAborted();
  // 预渲染阶段只需完成布局。等窗口可见后再确认绘制并移除原生卡片，避免后台帧限速延误交接。
  if (document.hidden) root.getBoundingClientRect();
  else await afterPaint(signal);
}
