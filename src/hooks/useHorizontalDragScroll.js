/** @file 为面包屑等横向滚动区域提供自定义滑块拖动行为。 */

import { useCallback, useRef } from 'react';

/**
 * 按内容宽度与可视宽度之比，将鼠标水平位移转换为内容滚动距离。
 * 仅响应鼠标主键，在文档上跟踪移动和松开事件，允许指针离开滑块。
 * @param {import('react').RefObject<HTMLElement>} scrollRef 可滚动的内容节点，拖动开始时应已有可视宽度。
 * @param {() => void} [updateScrollbar] 每次写入 scrollLeft 后刷新滑块位置。
 * @returns {{onThumbMouseDown: import('react').MouseEventHandler}} 将 onThumbMouseDown 绑定到滑块的 onMouseDown。
 */
export function useHorizontalDragScroll(scrollRef, updateScrollbar) {
  const startX = useRef(0);
  const startScrollLeft = useRef(0);

  /** 根据水平位移滚动内容。 */
  const onMouseMove = useCallback((e) => {
    const el = scrollRef.current;
    if (!el) return;
    const dx = e.clientX - startX.current;
    // 将滑块移动的像素距离换算成内容区应滚动的像素距离。
    const scrollRatio = el.scrollWidth / el.clientWidth;
    el.scrollLeft = startScrollLeft.current + dx * scrollRatio;
    updateScrollbar?.();
  }, [scrollRef, updateScrollbar]);

  /** 松开鼠标后解除拖动监听。 */
  const onMouseUp = useCallback(() => {
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
  }, [onMouseMove]);

  /** 拖动滚动条前记录初始位置。 */
  const onThumbMouseDown = useCallback((e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = scrollRef.current;
    if (!el) return;
    startX.current = e.clientX;
    startScrollLeft.current = el.scrollLeft;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'grabbing';
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [scrollRef, onMouseMove, onMouseUp]);

  return { onThumbMouseDown };
}
