import { useSyncExternalStore } from 'react';

/** 站点切换按钮和安装器的系统主题监听都会更新根元素。 */
function observeTheme(notify) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

/** 读取当前页面实际使用的配色。 */
function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** 让需要按主题替换素材的海报及时响应切换。 */
export default function usePosterTheme() {
  return useSyncExternalStore(observeTheme, currentTheme);
}
