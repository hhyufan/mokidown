import { useSyncExternalStore } from 'react';

/** 跟踪独立网页和内置文档共用的根节点主题，不依赖桌面应用存储。 */
function subscribe(notify) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

/** 读取文档导航器已经解析出的明暗主题。 */
function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** 让图库、空状态等宿主组件随文档换色，同时保留示例的交互状态。 */
export default function useDocumentTheme(select) {
  const theme = useSyncExternalStore(subscribe, currentTheme);
  return select({ theme });
}
