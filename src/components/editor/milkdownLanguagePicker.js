import { isImeComposing } from '@utils/keyboard';
import { editorPopupBounds, markdownPopupScroller, placeEditorPopup } from './editorPopupPlacement';

/** 为 Milkdown 已有的代码语言列表补上边界定位，保持语言搜索和选择由原来的节点视图处理。 */
export function installLanguagePickerPlacement(root) {
  let release;

  /** 搜索框出现后才跟踪弹层，避免长文档中每个代码块常驻布局监听。 */
  const activate = (event) => {
    const picker = event.target.closest?.('.milkdown-code-block .language-picker');
    const button = picker?.parentElement.querySelector('.language-button');
    const list = picker?.querySelector('.list-wrapper');
    if (!button || !list) return;
    release?.();
    const scroller = markdownPopupScroller(button);

    /** 按按钮实际位置上下翻转并收窄列表，兼容预览滚动区作为 fixed 定位包含块的情况。 */
    const place = () => {
      if (!list.isConnected) {
        dispose();
        return;
      }
      const anchor = button.getBoundingClientRect();
      const bounds = editorPopupBounds(window, scroller?.getBoundingClientRect());
      if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) {
        if (button.dataset.expanded === 'true') button.click();
        return;
      }
      const rect = picker.getBoundingClientRect();
      const { left, top, maxWidth, maxHeight } = placeEditorPopup(
        bounds, anchor, rect.width, rect.height,
      );
      picker.style.maxWidth = `${maxWidth}px`;
      list.style.maxHeight = `${maxHeight}px`;
      picker.style.left = `${picker.offsetLeft + left - rect.left}px`;
      picker.style.top = `${picker.offsetTop + top - rect.top}px`;
    };

    /** Esc 放弃尚未确认的语言，组词中的 Esc 仍留给输入法。 */
    const cancel = (key) => {
      if (key.key !== 'Escape' || isImeComposing(key) || button.dataset.expanded !== 'true') return;
      key.preventDefault();
      key.stopImmediatePropagation();
      button.click();
      button.focus({ preventScroll: true });
    };

    const observer = new ResizeObserver(place);
    /** 搜索面板移除或编辑器卸载时释放本次打开的监听。 */
    function dispose() {
      if (release === dispose) release = undefined;
      observer.disconnect();
      picker.removeEventListener('keydown', cancel, true);
      scroller?.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
    }
    release = dispose;
    observer.observe(list);
    observer.observe(button);
    if (scroller) observer.observe(scroller);
    picker.addEventListener('keydown', cancel, true);
    scroller?.addEventListener('scroll', place);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    place();
  };

  root.addEventListener('focusin', activate);
  return () => {
    root.removeEventListener('focusin', activate);
    release?.();
  };
}
