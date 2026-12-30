import { useLayoutEffect } from 'react';

/**
 * 首次排版和改变栏宽、字号后先让浏览器记住每段真实行高，再跳过离屏段落。
 * 不按一行估算多行正文，否则滚动高度偏短，跳转时还会不断改变。
 * @param {object} ref 预览滚动容器。
 * @param {boolean} enabled 仅对长文启用。
 * @param {unknown} layout 发生整体重排时变化的文档或结构标识。
 * @param {number} fontSize 当前字号。
 * @param {number} lineHeight 当前行高。
 */
export function useParagraphWindow(ref, enabled, layout, fontSize, lineHeight) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !enabled || typeof ResizeObserver === 'undefined') return;
    let frame;
    let width;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry.contentRect.width;
      if (next === width) return;
      width = next;
      cancelAnimationFrame(frame);
      root.removeAttribute('data-paragraphs-ready');
      if (!width) return;
      // 尺寸变化时需要一帧重新排版，再一帧启用视口外跳过。
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => root.setAttribute('data-paragraphs-ready', ''));
      });
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      root.removeAttribute('data-paragraphs-ready');
    };
  }, [ref, enabled, layout, fontSize, lineHeight]);
}
