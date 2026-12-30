import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import useThemeStore from '@store/useThemeStore';
import { getBackgroundTransparency } from '@utils/backgroundImage';
import { hasWorkspaceBackground, selectBackgroundTransparency } from '@utils/workspaceBackground';
import bridgeScript from '@utils/previewFrameBridge.js?raw';
import bridgeUrl from '@utils/previewFrameBridge.js?url&no-inline';

export { bridgeScript as previewFrameBridgeScript };
/** 供受 CSP 限制的同源预览和沙箱 HTML 加载的独立脚本地址。 */
export const previewFrameBridgeUrl = new URL(bridgeUrl, document.baseURI).href;

/**
 * 每次 iframe 加载或编辑器设置变化后同步配色与链接偏好。
 * 配色独立于壁纸开关，网页回报实际使用的配色，以便为固定配色的页面选择可读的遮罩。
 */
export default function usePreviewFrame(iframeRef, { onNavigate, onPage, transparent = true, selfStyled = false } = {}) {
  const enabled = useConfigStore((state) => transparent && hasWorkspaceBackground(state));
  const transparency = useConfigStore(selectBackgroundTransparency);
  const captureLinks = useConfigStore((state) => state.openLinksInEditor === true);
  const editorTheme = useThemeStore((state) => state.theme);
  const callbacks = useRef(null);
  callbacks.current = { onNavigate, onPage };
  const [pageTheme, setPageTheme] = useState(null);
  /** 将最新配置同步到预览框架。 */
  const sync = useCallback(() => {
    const frame = iframeRef.current;
    if (!frame?.contentWindow) return;
    frame.style.colorScheme = editorTheme;
    try {
      // 同源页面在普通浏览器中可直接安装脚本，跨域页面由 WebView2 在文档创建时注入。
      const document = frame.contentDocument;
      if (document && !frame.contentWindow.__mokiPreviewBridge && !document.querySelector('script[data-moki-bridge]')) {
        const script = document.createElement('script');
        // 桌面端 CSP 禁止内联脚本。桥接文件就绪后会主动请求当前主题。
        script.dataset.mokiBridge = '';
        script.src = previewFrameBridgeUrl;
        (document.head || document.documentElement).append(script);
      }
    } catch { /* 跨域文档仍可通过下方的消息通道接收设置。 */ }
    frame.contentWindow.postMessage({
      type: 'mokidown:preview-theme', enabled, captureLinks, editorTheme, selfStyled,
    }, '*');
  }, [enabled, captureLinks, editorTheme, iframeRef, selfStyled]);
  useLayoutEffect(() => {
    sync();
  }, [sync]);
  useEffect(() => {
    /** 处理预览框架返回的页面事件。 */
    const receive = (event) => {
      const frame = iframeRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const { type, scheme, theme } = event.data || {};
      if (type === 'mokidown:preview-ready') sync();
      if (type === 'mokidown:preview-page' && callbacks.current.onPage && Array.isArray(event.data.icons)) {
        // 只接受与消息来源同源的页面地址，防止伪造地址栏内容。
        const { url, icons } = event.data;
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
          try {
            if (new URL(url).origin === event.origin) callbacks.current.onPage(url, icons);
          } catch { /* 忽略格式无效的地址。 */ }
        }
      }
      if (type === 'mokidown:preview-link' && captureLinks && (navigator.userActivation?.isActive ?? true)) {
        const { url, mode, activate } = event.data;
        if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return;
        const editor = useEditorStore.getState();
        if (mode === 'current' && callbacks.current.onNavigate) callbacks.current.onNavigate(url);
        else if (mode === 'split') editor.openWebSplit(url);
        else if (mode === 'tab' || mode === 'current') editor.openWebTab(url, { activate: activate !== false });
      }
      if (type === 'mokidown:preview-scheme' && enabled && ['light', 'dark', 'light dark'].includes(scheme)
        && (theme === 'light' || theme === 'dark')) {
        setPageTheme(theme);
      }
    };
    window.addEventListener('message', receive);
    return () => {
      window.removeEventListener('message', receive);
    };
  }, [enabled, captureLinks, iframeRef, sync]);
  const washTheme = selfStyled ? editorTheme : pageTheme;
  return {
    editorTheme,
    wallpaperEnabled: enabled,
    syncFrameTheme: sync,
    wallpaperProps: enabled && washTheme ? {
      'data-preview-theme': washTheme,
      style: { '--moki-preview-wash': `${getBackgroundTransparency(transparency, washTheme)}%` },
    } : {},
  };
}
