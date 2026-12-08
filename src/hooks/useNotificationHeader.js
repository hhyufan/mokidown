import { useLayoutEffect, useRef } from 'react';

export function useNotificationHeader(active = true) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const header = ref.current;
    if (!active || !header) return undefined;
    const root = header.ownerDocument.documentElement;
    const property = '--moki-notification-header-bottom';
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
