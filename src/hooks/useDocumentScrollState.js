import { useLayoutEffect } from 'react';
import { observeMermaidLayout } from '@utils/mermaidScroll';
import { getDocumentViewState, registerDocumentViewState, requestDocumentViewStateSave } from '@utils/documentViewState';

// 记录文档在各视图中的滚动位置。后台分析或图片解码可能增加内容高度，恢复时等待可滚动范围足够。
// 用户主动滚动后立即停止重试。
/** 按标签记录正文滚动位置。 */
export function useDocumentScrollState(ref, tabId, surface, ready = true) {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !tabId || !ready) return undefined;
    const saved = getDocumentViewState(tabId, surface);
    let restoring = Boolean(saved && (saved.top > 0 || saved.left > 0));
    let offset = saved;
    /** 读取当前视口偏移。 */
    const readOffset = () => {
      if (!restoring && element.clientHeight) offset = { top: element.scrollTop, left: element.scrollLeft };
      return offset;
    };
    /** 把记录的位置应用到可用视口。 */
    const apply = () => {
      if (!restoring) return;
      element.scrollTop = saved.top;
      element.scrollLeft = saved.left || 0;
      if (Math.abs(element.scrollTop - saved.top) < 1) {
        restoring = false;
        observer.disconnect();
      }
    };
    const observer = new MutationObserver(apply);
    if (restoring) observer.observe(element, { childList: true, subtree: true });
    /** 停止延迟恢复以免覆盖用户滚动。 */
    const cancelRestore = () => { restoring = false; observer.disconnect(); };
    const stopDiagrams = surface === 'tree' ? undefined : observeMermaidLayout(element, cancelRestore);
    /** 保存离开文档时的位置。 */
    const save = () => {
      if (restoring || !element.clientHeight) return;
      readOffset();
      requestDocumentViewStateSave();
    };
    const stopView = registerDocumentViewState(surface, () => tabId, readOffset);
    element.addEventListener('scroll', save, { passive: true });
    element.addEventListener('wheel', cancelRestore, { passive: true });
    element.addEventListener('pointerdown', cancelRestore);
    element.addEventListener('keydown', cancelRestore);
    element.addEventListener('load', apply, true);
    apply();
    return () => {
      stopDiagrams?.();
      stopView(); observer.disconnect();
      element.removeEventListener('scroll', save);
      element.removeEventListener('wheel', cancelRestore);
      element.removeEventListener('pointerdown', cancelRestore);
      element.removeEventListener('keydown', cancelRestore);
      element.removeEventListener('load', apply, true);
    };
  }, [ref, tabId, surface, ready]);
}
