import { forwardRef } from 'react';
import { createPortal } from 'react-dom';

/**
 * 浮层的根元素。默认就地渲染，portal 可传 true（挂到 body）或指定容器。
 * 定位和交互由调用方负责，壁纸、主题和边框由全局浮层样式提供。
 * 第三方控件无法包裹时，在根元素上设置 data-moki-surface 即可。
 */
const FloatingSurface = forwardRef(function FloatingSurface(
  { as: Element = 'div', portal = false, ...props },
  ref,
) {
  const surface = <Element {...props} ref={ref} data-moki-surface="" />;
  return portal ? createPortal(surface, portal === true ? document.body : portal) : surface;
});

export default FloatingSurface;
