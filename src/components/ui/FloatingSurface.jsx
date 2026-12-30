import { forwardRef } from 'react';
import { createPortal } from 'react-dom';

/**
 * 统一浮层的主题、壁纸和边框，定位与交互由调用方负责。
 * 无法包装的第三方控件可在其浮层根元素添加 data-moki-surface 获得同一套样式。
 * @param {Object} props 原生属性和事件传给实际根节点。
 * @param {import('react').ElementType} [props.as='div'] 根元素或能透传 ref 和数据属性的组件。
 * @param {boolean|Element|DocumentFragment} [props.portal=false] 传 true 挂到 document.body，也可直接指定容器。
 * @param {import('react').Ref} ref 指向实际浮层根节点。
 * @returns {import('react').ReactElement|import('react').ReactPortal} 原位渲染的元素或挂到指定容器的浮层。
 */
const FloatingSurface = forwardRef(function FloatingSurface(
  { as: Element = 'div', portal = false, ...props },
  ref,
) {
  const surface = <Element {...props} ref={ref} data-moki-surface="" />;
  return portal ? createPortal(surface, portal === true ? document.body : portal) : surface;
});

export default FloatingSurface;
