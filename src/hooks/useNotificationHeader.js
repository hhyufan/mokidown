import { useLayoutEffect, useRef } from 'react';

/** 将标题栏下沿同步到全局通知的定位变量。返回值绑定到标题栏，停用或卸载时清理尺寸观察。 */
export function useNotificationHeader(active = true) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const header = ref.current;
    if (!active || !header) return undefined;
    const root = header.ownerDocument.documentElement;
    const property = '--moki-notification-header-bottom';
    /** 跟踪通知区相对于标题栏的位置。 */
    const update = () => {
      root.style.setProperty(property, `${header.getBoundingClientRect().bottom}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(header, { box: 'border-box' });
    return () => {
      observer.disconnect();
      root.style.removeProperty(property);
    };
  }, [active]);
  return ref;
}
