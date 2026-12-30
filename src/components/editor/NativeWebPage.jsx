import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Channel } from '@tauri-apps/api/core';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import useThemeStore from '@store/useThemeStore';
import { invoke } from '@utils/tauriInvoke';
import { openExternal } from '@utils/tauriApi';
import { getBackgroundTransparency, readBackgroundImage } from '@utils/backgroundImage';
import {
  getCustomBackgroundId,
  getDefaultBackgroundUrl,
  selectBackgroundTransparency,
} from '@utils/workspaceBackground';
import { MONACO_POPUPS } from '@hooks/useBackgroundSurfaces';
import { observeNativePreview } from './nativePreviewObservers';

// Windows 原生子窗口始终在 DOM 上方。编辑器浮层与网页相交时暂时隐藏原生窗口。
const OVERLAYS = [
  '[data-moki-surface]',
  '.cm-tooltip',
  '.moki-ui-modal-mask',
  '.moki-ui-modal-wrap',
  '.moki-ui-drawer-content-wrapper',
  '.moki-ui-dropdown-menu',
  '.moki-ui-select-dropdown',
  '.moki-ui-popover-inner',
  '.moki-ui-tooltip-inner',
  '.search-dropdown__panel',
  '.monaco-context-menu',
  '.footer__dropdown',
  '.task-panel',
  '.notif',
  '.external-file-notice',
  MONACO_POPUPS,
].join(',');
const LOAD_TIMEOUT_MS = 25000;
let wallpaperCache;

/** 将壁纸编码成原生接口接收的不含数据头的 Base64 字符串。 */
function encodeWallpaper(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    /** 读取完成后转交资源内容。 */
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    /** 报告资源读取失败。 */
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** 内置壁纸直接传输。自定义大图先等比缩放，限制跨进程传输开销。 */
async function loadPreviewWallpaper(id, defaultUrl) {
  if (defaultUrl) {
    const response = await fetch(defaultUrl);
    if (!response.ok) throw new Error(`Could not load wallpaper: ${response.status}`);
    return encodeWallpaper(await response.blob());
  }
  const blob = await readBackgroundImage(id);
  if (!blob) return null;
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encoded = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/webp', 0.9); });
    return encoded ? encodeWallpaper(encoded) : null;
  } finally {
    bitmap.close();
  }
}

/** 多个标签共用同一张壁纸的异步结果，失败后允许重试。 */
function previewWallpaper(id, defaultUrl) {
  const key = defaultUrl ? `default:${defaultUrl}` : `custom:${id}`;
  if (wallpaperCache?.key === key) return wallpaperCache.image;
  const image = loadPreviewWallpaper(id, defaultUrl);
  wallpaperCache = { key, image };
  void image.catch(() => {
    if (wallpaperCache?.image === image) wallpaperCache = null;
  });
  return image;
}

/** 排除隐藏和没有面积的浮层，只检查实际落在网页范围内的控件。 */
function isCovered(rect) {
  return [...document.querySelectorAll(OVERLAYS)].some((element) => {
    const box = element.getBoundingClientRect();
    if (
      box.width <= 0 ||
      box.height <= 0 ||
      box.right <= rect.left ||
      box.left >= rect.right ||
      box.bottom <= rect.top ||
      box.top >= rect.bottom
    )
      return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none';
  });
}

/** 将视口和壁纸的 CSS 坐标换算为设备像素。两端独立取整，避免缩放后边缘出现缝隙。 */
function measureBounds(element, ready, enabled) {
  const box = element.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const x = Math.round(box.left * ratio);
  const y = Math.round(box.top * ratio);
  const workspace = element.closest('.editor-content__workspace')?.getBoundingClientRect();
  let wallpaper = null;
  if (enabled) {
    const styles = getComputedStyle(document.documentElement);
    const [width, height] = styles
      .getPropertyValue('--moki-background-size')
      .trim()
      .split(/\s+/)
      .map(parseFloat);
    const left = parseFloat(styles.getPropertyValue('--moki-background-x'));
    const top = parseFloat(styles.getPropertyValue('--moki-background-y'));
    if (width > 0 && height > 0 && Number.isFinite(left) && Number.isFinite(top)) {
      wallpaper = {
        x: Math.round(left * ratio) - x,
        y: Math.round(top * ratio) - y,
        width: Math.round(width * ratio),
        height: Math.round(height * ratio),
      };
    }
  }
  return {
    x,
    y,
    width: Math.round(box.right * ratio) - x,
    height: Math.round(box.bottom * ratio) - y,
    client: {
      width: Math.round(window.innerWidth * ratio),
      height: Math.round(window.innerHeight * ratio),
      fillsBottom: Boolean(workspace && Math.abs(box.bottom - workspace.bottom) < 1),
    },
    wallpaper,
    visible:
      ready &&
      element.isConnected &&
      !element.closest('[hidden]') &&
      box.width > 0 &&
      box.height > 0 &&
      element.getClientRects().length > 0 &&
      !document.hidden &&
      !isCovered(box),
  };
}

/**
 * 在 Windows 编辑器中管理一个 WebView2 子窗口。
 * revision 过滤过期导航回执，activation 拦截切换标签前发出的旧布局。
 * 重试时创建新的会话标识，以便旧请求迟到时只关闭原来的窗口。
 */
export default function NativeWebPage({ url, revision = 0, reload = false, active, onPage }) {
  const { t } = useTranslation();
  const viewport = useRef(null);
  const scheduleLayout = useRef(null);
  const activeSession = useRef(null);
  const request = useRef(null);
  request.current = { url, revision, reload };
  const [attempt, setAttempt] = useState(0);
  const darkTheme = useThemeStore((state) => state.theme === 'dark');
  const wallpaperId = useConfigStore((state) =>
    state.backgroundEnabled ? getCustomBackgroundId(state) : '',
  );
  const defaultUrl = useConfigStore((state) =>
    state.backgroundEnabled ? getDefaultBackgroundUrl(state, darkTheme ? 'dark' : 'light') : undefined,
  );
  const wallpaperEnabled = Boolean(wallpaperId || defaultUrl);
  const transparency = useConfigStore(selectBackgroundTransparency);
  const appearance = useRef(null);
  appearance.current = {
    enabled: wallpaperEnabled,
    light: getBackgroundTransparency(transparency, 'light'),
    dark: getBackgroundTransparency(transparency, 'dark'),
    darkTheme,
  };
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;
  const [state, setState] = useState({ type: 'loading' });

  useLayoutEffect(() => {
    const element = viewport.current;
    const id = crypto.randomUUID();
    const events = new Channel();
    let disposed = false;
    let failed = false;
    let ready = false;
    let opened = false;
    let applying = false;
    let layoutPending = false;
    let frame = 0;
    let lastBounds = '';
    let failedNavigation = -1;
    let presenting = false;
    let activation = 0;
    const initial = request.current;
    let currentRevision = initial.revision;
    let loadTimeout;

    /** 更新原生网页视图状态。 */
    const update = () => {
      frame = 0;
      if (!opened || disposed || !presenting) return;
      if (applying) {
        layoutPending = true;
        return;
      }
      layoutPending = false;
      const appearanceOptions = appearance.current;
      const bounds = measureBounds(element, ready, appearanceOptions.enabled);
      const key = JSON.stringify({ bounds, appearance: appearanceOptions });
      if (key === lastBounds) return;
      lastBounds = key;
      applying = true;
      void invoke('native_web_preview_layout', {
        id,
        bounds,
        appearance: appearanceOptions,
        activation,
      })
        .catch(fail)
        .finally(() => {
          applying = false;
          if (layoutPending && !frame) update();
        });
    };
    /** 合并同帧的布局请求。 */
    const schedule = () => {
      if (!frame && !disposed && presenting) frame = requestAnimationFrame(update);
    };
    scheduleLayout.current = schedule;
    /** 将最新边界发送给原生窗口。 */
    const flushLayout = () => {
      if (frame) cancelAnimationFrame(frame);
      update();
    };
    /** 请求后端关闭当前网页会话。 */
    const close = () => invoke('native_web_preview_close', { id }).catch(() => {});
    /** 释放原生会话关联资源。 */
    const release = () => {
      // React 卸载不会销毁原生子窗口。先使在途的可见布局失效，再释放控制器。
      presenting = false;
      activation += 1;
      void invoke('native_web_preview_hide', { id, activation }).catch(() => {});
      void close();
    };
    const observers = observeNativePreview(element, schedule, dispose);
    /** 报告加载失败并停止更新。 */
    const fail = (error) => {
      if (disposed || failed) return;
      failed = true;
      observers.disconnect();
      clearTimeout(loadTimeout);
      opened = false;
      ready = false;
      setState({ type: 'error', message: String(error?.message || error) });
      release();
    };
    /** 切换到页面加载状态。 */
    const beginLoading = () => {
      clearTimeout(loadTimeout);
      failedNavigation = -1;
      ready = false;
      if (opened && presenting) {
        // 原生窗口在 React 加载提示上方。旧布局可能尚未返回，直接隐藏并使旧序号失效。
        // 给下一次布局保留更大的序号，迟到的隐藏请求也不能遮住已就绪的新页面。
        const hideActivation = activation + 1;
        activation = hideActivation + 1;
        lastBounds = '';
        void invoke('native_web_preview_hide', { id, activation: hideActivation }).catch(fail);
      }
      setState({ type: 'loading' });
      loadTimeout = setTimeout(() => {
        ready = false;
        setState({ type: 'error', timedOut: true });
        flushLayout();
      }, LOAD_TIMEOUT_MS);
    };

    /** 处理当前网页会话的原生事件。 */
    events.onmessage = (event) => {
      if (disposed || failed) return;
      if (event.revision != null && event.revision !== currentRevision) return;
      if (event.type === 'page') onPageRef.current?.(event.url, event.icons);
      if (event.type === 'error') fail(event.message);
      if (event.type === 'contentReady' && event.navigationId !== failedNavigation) {
        clearTimeout(loadTimeout);
        ready = true;
        setState({ type: 'ready' });
        flushLayout();
      }
      if (event.type === 'navigation' && !event.success) {
        clearTimeout(loadTimeout);
        failedNavigation = event.navigationId;
        ready = false;
        setState({ type: 'error', status: event.status, code: event.code });
        flushLayout();
      }
      if (event.type === 'popup' && presenting) {
        if (useConfigStore.getState().openLinksInEditor)
          useEditorStore.getState().openWebTab(event.url);
        else void openExternal(event.url).catch(() => {});
      }
    };

    beginLoading();
    const opening = invoke('native_web_preview_open', {
      id,
      url: initial.url,
      revision: initial.revision,
      bounds: measureBounds(element, false, appearance.current.enabled),
      appearance: appearance.current,
      events,
    }).then(() => {
      // 打开请求可能晚于卸载，重复关闭同一个会话是安全的。
      if (disposed || failed) return close();
      opened = true;
      flushLayout();
    }, fail);
    /** 请求网页跳转到目标地址。 */
    const navigate = (next) => {
      if (next.revision <= currentRevision) return;
      if (failed) {
        setAttempt((value) => value + 1);
        return;
      }
      currentRevision = next.revision;
      beginLoading();
      void opening
        .then(() => {
          if (!disposed && !failed && currentRevision === next.revision) {
            return invoke('native_web_preview_navigate', { id, ...next });
          }
          return undefined;
        })
        .catch((error) => {
          if (currentRevision === next.revision) fail(error);
        });
    };
    /** 随标签激活状态显示或隐藏网页。 */
    const setActive = (next) => {
      if (disposed || failed || presenting === next) return;
      presenting = next;
      observers.setActive(next);
      activation += 1;
      lastBounds = '';
      if (next) {
        schedule();
      } else if (opened) {
        // 隐藏不等待上一轮布局回执。
        void invoke('native_web_preview_hide', { id, activation }).catch(fail);
      }
    };
    activeSession.current = { id, opening, navigate, setActive };
    const resize = new ResizeObserver(() => {
      if (frame) cancelAnimationFrame(frame);
      update();
    });
    resize.observe(element);
    /** 注销事件并取消剩余布局任务。 */
    function dispose() {
      if (disposed) return;
      disposed = true;
      if (!failed) release();
      scheduleLayout.current = null;
      activeSession.current = null;
      clearTimeout(loadTimeout);
      /** 忽略销毁后迟到的原生消息。 */
      events.onmessage = () => {};
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      observers.disconnect();
      window.removeEventListener('pagehide', onPageHide);
    }
    /** 页面退出时释放原生视图。 */
    const onPageHide = (event) => {
      if (!event.persisted) dispose();
    };
    window.addEventListener('pagehide', onPageHide);
    return dispose;
  }, [attempt]);
  useLayoutEffect(() => {
    activeSession.current?.setActive(active);
  }, [attempt, active]);
  useLayoutEffect(() => {
    activeSession.current?.navigate({ url, revision, reload });
  }, [attempt, reload, revision, url]);
  useLayoutEffect(() => {
    scheduleLayout.current?.();
  }, [wallpaperEnabled, transparency, darkTheme]);
  useEffect(() => {
    const session = activeSession.current;
    if (!session) return undefined;
    if (!wallpaperEnabled && !session.wallpaperRequested) return undefined;
    session.wallpaperRequested = wallpaperEnabled;
    let cancelled = false;
    const image = wallpaperEnabled ? previewWallpaper(wallpaperId, defaultUrl) : Promise.resolve(null);
    void Promise.all([session.opening, image])
      .then(([, data]) => {
        if (!cancelled && activeSession.current === session)
          return invoke('native_web_preview_wallpaper', { id: session.id, image: data });
        return undefined;
      })
      .catch((error) => {
        if (!cancelled) console.warn('Could not prepare the preview wallpaper', error);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, defaultUrl, wallpaperEnabled, wallpaperId]);

  return (
    <div className="web-page__viewport web-page__native preview-wallpaper" ref={viewport}>
      {state.type === 'loading' && <span role="status">{t('web.loading')}</span>}
      {state.type === 'error' && (
        <div className="web-page__native-error" role="alert">
          <strong>{t('web.loadFailed')}</strong>
          <span>
            {state.timedOut
              ? t('web.loadTimeout')
              : state.message ||
                (state.status > 0 ? `HTTP ${state.status}` : `WebView2 ${state.code}`)}
          </span>
        </div>
      )}
    </div>
  );
}
