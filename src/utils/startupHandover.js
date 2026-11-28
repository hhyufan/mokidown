// The native coordinator owns window visibility. Only announce a complete frame.
export function announceMainWindowReady(preparation) {
  const bridge = window.__TAURI_INTERNALS__;
  if (!bridge?.invoke) return () => {};
  let cancelled = false;
  let sent = false;
  const send = () => {
    if (cancelled || sent) return;
    sent = true;
    bridge.invoke('main_window_ready', { dark: document.documentElement.dataset.theme === 'dark' })
      .catch((error) => console.warn('[startup] Could not announce main window readiness:', error));
  };
  Promise.resolve(preparation).then(send, (error) =>
    console.warn('[startup] Could not prepare the first workspace frame:', error),
  );
  return () => { cancelled = true; };
}

function inViewport(element) {
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && box.right > 0 && box.bottom > 0 &&
    box.left < window.innerWidth && box.top < window.innerHeight &&
    (element.checkVisibility?.({ visibilityProperty: true }) ?? true);
}

function waitForPendingContent() {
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

const decode = (image) => image.decode?.().catch(() => {});

export async function waitForVisibleAssets(background) {
  const wallpaper = background && new Image();
  if (wallpaper) wallpaper.src = background;
  await waitForPendingContent();
  // Decoded images and fonts may change which content intersects the viewport.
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
  // The pane entrance transition is for tab changes. A restored workspace
  // starts with the fully opaque editor on its first native frame.
  for (const animation of document.getAnimations?.() ?? []) {
    if (animation.animationName === 'editor-content-fade-in') animation.finish();
  }
  // Let WebView2 submit the completed layout. Hidden windows can throttle rAF.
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
