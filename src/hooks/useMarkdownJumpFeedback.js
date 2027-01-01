import { useCallback, useEffect, useRef } from 'react';
import { anchorMarkdownJump } from '@utils/mermaidScroll';
import '@styles/markdown-jump.scss';
import { showMarkdownJumpLine } from './markdownJumpLine';

export const markdownJumpDuration = 4000;
export const markdownLineDuration = 1000;

/** 为大纲和代码块跳转提供临时高亮与滚动锚定。再次跳转、换文档或卸载时取消上一轮定位。 */
export function useMarkdownJumpFeedback(documentId) {
  const pending = useRef(null);
  /** 移除上次跳转的标记。 */
  const clear = useCallback(() => {
    const job = pending.current;
    if (!job) return;
    cancelAnimationFrame(job.frame);
    clearTimeout(job.timer);
    job.release?.();
    job.removeLine?.();
    job.removeHighlight?.();
    pending.current = null;
  }, []);
  useEffect(() => clear, [documentId, clear]);

  return useCallback((target, { scroll = true, className, highlight, waitForLayout = false } = {}) => {
    if (!target) return;
    clear();
    const job = {};
    pending.current = job;
    const deadline = performance.now() + 500;
    /** 解析目标在视图中的位置。 */
    const resolve = () => typeof target === 'function' ? target() : target;
    /** 短暂突出本次跳转目标。 */
    const show = () => {
      const element = resolve();
      if (!element?.isConnected) {
        clear();
        return;
      }
      if (waitForLayout && !element.getClientRects().length) {
        // 分栏模式下源码编辑器可能在事件发出之后才展开目标折叠块。
        if (performance.now() < deadline) job.frame = requestAnimationFrame(show);
        else clear();
        return;
      }
      if (highlight) {
        job.removeHighlight = highlight();
      } else {
        element.classList.add('markdown-jump-target');
        if (className) element.classList.add(className);
        /** 仅移除当前任务创建的高亮。 */
        job.removeHighlight = () => {
          element.classList.remove('markdown-jump-target');
          if (className) element.classList.remove(className);
        };
      }
      const code = className === 'knowledge-tree-target';
      if (!code) job.removeLine = showMarkdownJumpLine(resolve(), markdownLineDuration);
      if (scroll) {
        const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const destination = resolve();
        job.release = anchorMarkdownJump(destination);
        destination?.scrollIntoView({ behavior: reduceMotion || job.release ? 'instant' : 'smooth', block: 'center' });
      }
      job.timer = setTimeout(clear, code ? markdownJumpDuration : markdownLineDuration);
    };
    // 等分栏完成布局并恢复视图状态后再定位。
    job.frame = requestAnimationFrame(() => {
      job.frame = requestAnimationFrame(show);
    });
  }, [clear]);
}
