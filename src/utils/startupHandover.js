import { isWindowsTauri } from './platform';

/**
 * 等首屏准备成功后向原生端发送一次就绪消息和当前主题，由原生端控制窗口显示。
 * Windows 主编辑器就绪后继续跟随主题。清理时取消待发通知和订阅。
 */
export function announceMainWindowReady(preparation, subscribeTheme) {
  const bridge = window.__TAURI_INTERNALS__;
  if (!bridge?.invoke) return () => {};
  let cancelled = false;
  let sent = false;
  let unsubscribe;
  /** 仅向原生窗口发送一次首屏就绪通知。 */
  const send = () => {
    if (cancelled || sent) return;
    sent = true;
    bridge.invoke('main_window_ready', { dark: document.documentElement.dataset.theme === 'dark' })
      .catch((error) => console.warn('[startup] Could not announce main window readiness:', error));
    // 最大化时 WebView2 提交新帧前可能短暂显示原生底色。只随主题变化更新，缩放时不发消息。
    if (isWindowsTauri() && subscribeTheme) {
      unsubscribe = subscribeTheme((current, previous) => {
        if (current.theme === previous.theme) return;
        bridge.invoke('sync_editor_background', { dark: current.theme === 'dark' })
          .catch((error) => console.warn('[theme] Could not update window background:', error));
      });
    }
  };
  Promise.resolve(preparation).then(send, (error) =>
    console.warn('[startup] Could not prepare the first workspace frame:', error),
  );
  return () => {
    cancelled = true;
    unsubscribe?.();
  };
}

/** 检查目标元素是否位于可见视口。 */
function inViewport(element) {
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && box.right > 0 && box.bottom > 0 &&
    box.left < window.innerWidth && box.top < window.innerHeight &&
    (element.checkVisibility?.({ visibilityProperty: true }) ?? true);
}

/** 等待首屏仍在加载的内容就绪。 */
function waitForPendingContent() {
  /** 列出首屏可见的待加载节点。 */
  const pending = () => Array.from(document.querySelectorAll('[data-startup-pending]')).some(inViewport);
  if (!pending()) return Promise.resolve();
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (pending()) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['data-startup-pending'],
    });
  });
}

/** 等待图片解码完成且不让损坏的图片阻塞启动。 */
const decode = (image) => image.decode?.().catch(() => {});

/**
 * 等待首屏内容、可见图片、壁纸和字体就绪，布局变化后继续检查新进入视口的图片。
 * 结束启动时的编辑区淡入效果，再给 WebView 一次提交完整布局的机会。
 */
export async function waitForVisibleAssets(background) {
  const wallpaper = background && new Image();
  if (wallpaper) wallpaper.src = background;
  await waitForPendingContent();
  // 图片解码和字体加载会引起重排，同一元素更换图片来源后也需重新检查。
  const seen = new WeakMap();
  let images;
  do {
    images = Array.from(document.images).filter((image) =>
      inViewport(image) && seen.get(image) !== image.src,
    );
    for (const image of images) {
      seen.set(image, image.src);
      if (!image.complete && image.loading === 'lazy') image.loading = 'eager';
    }
    await Promise.all([...images.map(decode), wallpaper && decode(wallpaper), document.fonts?.ready]);
    await waitForPendingContent();
  } while (images.length);
  // 淡入用于切换标签，恢复工作区时原生窗口首帧应直接显示完整编辑器。
  for (const animation of document.getAnimations?.() ?? []) {
    if (animation.animationName === 'editor-content-fade-in') animation.finish();
  }
  // 等待 WebView2 提交布局，隐藏窗口可能限制动画帧频率，因此同时设置超时。
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      cancelAnimationFrame(frame);
      resolve();
    }, 50);
    const frame = requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
