import { invoke } from '@utils/tauriInvoke';

/**
 * 连续等待两次动画帧回调，给浏览器留出绘制机会。后台限速时 250 毫秒后继续，不能据此断定已显示。
 * @returns {Promise<void>} 收到取消信号时清理帧和计时器，并以 AbortError 拒绝。
 */
export function afterPaint(signal) {
  return new Promise((resolve, reject) => {
    let frame;
    /** 清理打开动画的资源。 */
    const stop = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    };
    /** 标记窗口打开流程完成。 */
    const done = () => { stop(); resolve(); };
    /** 中止等待中的打开操作。 */
    const abort = () => { stop(); reject(new DOMException('Aborted', 'AbortError')); };
    // 调用 reader_present 之前，隐藏的 WebView 可能降低动画帧频率。
    const timeout = setTimeout(done, 250);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(done); });
  });
}

/** 播放阅读窗口入场过渡。 */
async function animate(element, keyframes, duration, signal, retainFinal = false) {
  signal?.throwIfAborted();
  if (!element) return;
  /** 交接到已就绪的阅读内容。 */
  const finish = () => { if (retainFinal) Object.assign(element.style, keyframes.at(-1)); };
  if (!element.animate || !duration) { finish(); return; }
  const animation = element.animate(keyframes, {
    duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards',
  });
  /** 取消当前窗口过渡。 */
  const abort = () => animation.cancel();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await animation.finished;
    signal?.throwIfAborted();
    finish();
  } finally {
    signal?.removeEventListener('abort', abort);
    animation.cancel();
  }
  signal?.throwIfAborted();
}

/** 按预览卡片宽高和相对阅读器左上角的偏移生成初始裁切区域，所有输入使用 CSS 像素。 */
export function openingClip(preview, geometry) {
  const x = geometry.offsetX;
  const y = geometry.offsetY;
  return `inset(${y}px calc(100% - ${x + preview.width}px) calc(100% - ${y + preview.height}px) ${x}px round 6px)`;
}

/**
 * 由原生拖拽卡片过渡到阅读器。先按最终尺寸排版正文，再展开裁切区域并平移标题。
 * @param {HTMLElement} root 阅读器容器，结束或中止时清除临时裁切和标题位移。
 * @param {object} preview 提供卡片尺寸及关闭对应预览窗口的令牌。
 * @param {object} geometry 卡片相对阅读器的初始偏移。
 * @param {AbortSignal} [signal] 文档切换时取消后续显示和动画。
 * @param {string} [backgroundUrl] 打开前尝试解码的背景图地址。
 */
export async function expandReader(root, preview, geometry, signal, backgroundUrl) {
  const title = root.querySelector('.reader__title');
  const clip = openingClip(preview, geometry);
  const translation = `translate(${geometry.offsetX}px, ${geometry.offsetY}px)`;
  root.style.clipPath = clip;
  if (title) title.style.transform = translation;
  try {
    const assets = [...root.querySelectorAll('.reader__title img')].map((image) => image.decode?.().catch(() => {}));
    if (backgroundUrl) {
      const image = new Image();
      image.src = backgroundUrl;
      assets.push(image.decode?.().catch(() => {}));
    }
    await Promise.all([...assets, document.fonts?.ready]);
    // 隐藏窗口的动画帧可能被限速。先同步触发布局，显示窗口后再等待绘制。
    root.getBoundingClientRect();
    signal?.throwIfAborted();
    await invoke('reader_present', { focus: false });
    await afterPaint(signal);
    signal?.throwIfAborted();
    // 替代内容有机会显示后再关闭同一次拖拽对应的原生卡片。
    await invoke('close_drag_preview', { token: preview.token });
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300;
    await Promise.all([
      // 四边共享同一进度，右下角沿对角线拉开；正文始终保持最终尺寸。
      animate(root, [{ clipPath: clip }, { clipPath: 'inset(0px round var(--radius, 10px))' }], duration, signal),
      animate(title, [{ transform: translation }, { transform: 'translate(0px, 0px)' }],
        duration, signal),
    ]);
  } finally {
    root.style.clipPath = '';
    if (title) {
      title.style.transform = '';
    }
  }
}

/** 背景图解码和字体等待结束后淡出阅读器遮罩，保留最终透明度。启用减少动态效果时直接应用终态。 */
export async function revealReader(cover, backgroundUrl, signal) {
  if (backgroundUrl) {
    const image = new Image();
    image.src = backgroundUrl;
    await image.decode?.().catch(() => {});
  }
  await document.fonts?.ready;
  await afterPaint(signal);
  const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 240;
  await animate(cover, [{ opacity: 1 }, { opacity: 0 }], duration, signal, true);
}
